import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { Role } from '../roles/role.entity';
import { RolesService } from '../roles/roles.service';
import { UsersService } from '../users/users.service';
import { Membership, type MembershipStatus, Organization } from './organization.entity';

export interface MembershipChange {
  roles?: string[];
  status?: MembershipStatus;
  reason?: string;
}

@Injectable()
export class MembershipsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly users: UsersService,
    private readonly roles: RolesService,
    private readonly audit: AuditService,
  ) {}

  listForOrganization(organizationId: string): Promise<Membership[]> {
    return this.dataSource.getRepository(Membership).find({
      where: { organizationId },
      relations: { user: true, roles: true },
      order: { createdAt: 'ASC' },
    });
  }

  /** Memberships of a user across organisations ("my account"); revoked ones excluded. */
  async listForUser(userId: string): Promise<Membership[]> {
    const memberships = await this.dataSource.getRepository(Membership).find({
      where: { userId },
      relations: { organization: true, roles: true },
      order: { createdAt: 'ASC' },
    });
    return memberships.filter((m) => m.status !== 'REVOKED');
  }

  /**
   * Adds a person (by mobile number) to an organisation with the given roles.
   * Roles must match the organisation type: hospital roles only in hospitals,
   * fleet roles only in fleet partners, platform roles only in the Bellnova
   * platform organisation.
   */
  async addMember(
    organizationId: string,
    phone: string,
    roleCodes: string[],
    actorUserId: string | null,
    options: { viaPlatformOverride?: boolean; reason?: string } = {},
  ): Promise<Membership> {
    return this.dataSource.transaction(async (tx) => {
      const organization = await this.loadActiveOrganization(tx, organizationId);
      const roles = await this.resolveRoles(organization, roleCodes);
      const { user } = await this.users.findOrCreateByPhone(phone, tx);

      if (actorUserId !== null && user.id === actorUserId) {
        throw new ForbiddenException('You cannot change your own membership');
      }

      const repo = tx.getRepository(Membership);
      const existing = await repo.findOne({ where: { organizationId, userId: user.id } });
      if (existing) {
        throw new ConflictException('This person is already a member of the organisation');
      }

      const membership = await repo.save(
        repo.create({
          organizationId,
          userId: user.id,
          status: 'ACTIVE',
          createdByUserId: actorUserId,
          roles,
        }),
      );

      await this.audit.record(
        {
          action: 'membership.created',
          entityType: 'membership',
          entityId: membership.id,
          organizationId,
          actorUserId,
          reason: options.reason ?? null,
          platformOverride: options.viaPlatformOverride ?? false,
          metadata: { memberUserId: user.id, roles: roles.map((r) => r.code).sort() },
        },
        tx,
      );
      return this.reload(tx, membership.id);
    });
  }

  async updateMember(
    organizationId: string,
    membershipId: string,
    change: MembershipChange,
    actorUserId: string,
    options: { viaPlatformOverride?: boolean } = {},
  ): Promise<Membership> {
    if (!change.roles && !change.status) {
      throw new BadRequestException('Provide roles and/or status to change');
    }

    return this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(Membership);
      // The membership must belong to the organisation in the URL. This blocks
      // editing another organisation's member through your own organisation.
      const locked = await tx.query<unknown[]>(
        'SELECT id FROM organization_memberships WHERE id = $1 AND organization_id = $2 FOR UPDATE',
        [membershipId, organizationId],
      );
      if (locked.length === 0) throw new NotFoundException('Membership not found');

      const membership = await repo.findOneOrFail({
        where: { id: membershipId },
        relations: { roles: true },
      });
      if (membership.userId === actorUserId) {
        throw new ForbiddenException('You cannot change your own membership');
      }
      if (membership.status === 'REVOKED') {
        throw new ConflictException('A revoked membership cannot be changed; add the person again');
      }

      const organization = await this.loadActiveOrganization(tx, organizationId);
      const previousRoles = membership.roles.map((r) => r.code).sort();
      const previousStatus = membership.status;

      if (change.roles) {
        membership.roles = await this.resolveRoles(organization, change.roles);
      }
      const keepsSuperAdmin =
        membership.roles.some((r) => r.code === 'SUPER_ADMIN') &&
        (change.status ?? membership.status) === 'ACTIVE';
      if (
        previousRoles.includes('SUPER_ADMIN') &&
        previousStatus === 'ACTIVE' &&
        !keepsSuperAdmin
      ) {
        const [{ others }] = await tx.query<{ others: number }[]>(
          `SELECT count(*)::int AS others FROM organization_memberships m
             JOIN membership_roles mr ON mr.membership_id = m.id
             JOIN roles r ON r.id = mr.role_id AND r.code = 'SUPER_ADMIN'
            WHERE m.status = 'ACTIVE' AND m.id <> $1`,
          [membership.id],
        );
        if (others === 0) {
          throw new ConflictException('The last active Super Admin cannot be removed');
        }
      }
      if (change.status) {
        membership.status = change.status;
      }
      await repo.save(membership);

      await this.audit.record(
        {
          action: 'membership.updated',
          entityType: 'membership',
          entityId: membership.id,
          organizationId,
          actorUserId,
          reason: change.reason ?? null,
          platformOverride: options.viaPlatformOverride ?? false,
          metadata: {
            memberUserId: membership.userId,
            previousRoles,
            roles: membership.roles.map((r) => r.code).sort(),
            previousStatus,
            status: membership.status,
          },
        },
        tx,
      );
      return this.reload(tx, membership.id);
    });
  }

  /**
   * Creates the first Super Admin. Refuses if any active Super Admin already
   * exists, so it cannot be used to escalate privileges later.
   */
  async bootstrapSuperAdmin(phone: string): Promise<Membership> {
    const [{ count }] = await this.dataSource.query<{ count: string }[]>(
      `SELECT count(*)::text AS count
         FROM organization_memberships m
         JOIN membership_roles mr ON mr.membership_id = m.id
         JOIN roles r ON r.id = mr.role_id AND r.code = 'SUPER_ADMIN'
        WHERE m.status = 'ACTIVE'`,
    );
    if (Number(count) > 0) {
      throw new ConflictException('A Super Admin already exists; add others through the API');
    }
    const platform = await this.dataSource
      .getRepository(Organization)
      .findOneOrFail({ where: { type: 'PLATFORM' } });
    return this.addMember(platform.id, phone, ['SUPER_ADMIN'], null, {
      reason: 'Initial Super Admin bootstrap (CLI)',
    });
  }

  /** Refuses a suspended organisation. A SETUP_PENDING hospital can still receive its first admins. */
  private async loadActiveOrganization(
    tx: EntityManager,
    organizationId: string,
  ): Promise<Organization> {
    const organization = await tx
      .getRepository(Organization)
      .findOne({ where: { id: organizationId } });
    if (!organization) throw new NotFoundException('Organization not found');
    if (organization.status === 'SUSPENDED') {
      throw new ConflictException('Organization is suspended');
    }
    return organization;
  }

  private async resolveRoles(organization: Organization, codes: string[]): Promise<Role[]> {
    const roles = await this.roles.findByCodes(codes);
    const found = new Set(roles.map((r) => r.code));
    const unknown = codes.filter((c) => !found.has(c));
    if (unknown.length > 0) {
      throw new BadRequestException(`Unknown role(s): ${unknown.join(', ')}`);
    }
    const invalid = roles.filter((r) => r.scope !== organization.type).map((r) => r.code);
    if (invalid.length > 0) {
      throw new BadRequestException(
        `Role(s) not allowed for a ${organization.type} organisation: ${invalid.join(', ')}`,
      );
    }
    return roles;
  }

  private reload(tx: EntityManager, membershipId: string): Promise<Membership> {
    return tx.getRepository(Membership).findOneOrFail({
      where: { id: membershipId },
      relations: { user: true, roles: true },
    });
  }
}
