import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { MfaService } from '../auth/mfa/mfa.service';
import { MembershipsService } from '../organizations/memberships.service';
import { maskPhone } from '../users/phone';
import type {
  AccessRequestDecisionDto,
  AccessRequestPage,
  AccessRequestQuery,
  RolesMatrix,
  StaffPage,
  StaffQuery,
} from './iam.dto';

/** At most this many open recovery requests per number (P1-D7). */
const MAX_PENDING_RECOVERY_PER_PHONE = 3;

/**
 * Staff access management for the Admin console (A-08, AU-03, AU-12). Reads memberships, roles and
 * sessions; writes go through MembershipsService and MfaService so their rules and audit apply.
 */
@Injectable()
export class IamService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly memberships: MembershipsService,
    private readonly mfa: MfaService,
    private readonly audit: AuditService,
  ) {}

  private async platformOrganizationId(): Promise<string> {
    const [row] = await this.dataSource.query<{ id: string }[]>(
      `SELECT id FROM organizations WHERE type = 'PLATFORM'`,
    );
    return row.id;
  }

  async listStaff(query: StaffQuery): Promise<StaffPage> {
    const params: unknown[] = [await this.platformOrganizationId()];
    const where: string[] = ['m.organization_id = $1'];
    if (query.status === 'INVITED') {
      where.push(`m.status = 'ACTIVE' AND ls.last_active_at IS NULL`);
    } else if (query.status === 'ACTIVE') {
      where.push(`m.status = 'ACTIVE' AND ls.last_active_at IS NOT NULL`);
    } else if (query.status) {
      params.push(query.status);
      where.push(`m.status = $${params.length}`);
    }
    if (query.role) {
      params.push(query.role);
      where.push(
        `EXISTS (SELECT 1 FROM membership_roles mr2 JOIN roles r2 ON r2.id = mr2.role_id WHERE mr2.membership_id = m.id AND r2.code = $${params.length})`,
      );
    }
    if (query.q?.trim()) {
      const q = query.q.trim();
      if (/^\d{3,}$/.test(q)) {
        params.push(`%${q}`);
        where.push(`u.phone_e164 LIKE $${params.length}`);
      } else {
        params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`);
        where.push(`u.display_name ILIKE $${params.length}`);
      }
    }
    const base = `
      FROM organization_memberships m
      JOIN users u ON u.id = m.user_id
      LEFT JOIN user_mfa f ON f.user_id = u.id
      LEFT JOIN LATERAL (SELECT max(s.last_used_at) AS last_active_at FROM auth_sessions s WHERE s.user_id = u.id) ls ON true
      WHERE ${where.join(' AND ')}`;
    const [{ total }] = await this.dataSource.query<{ total: number }[]>(
      `SELECT count(*)::int AS total ${base}`,
      params,
    );
    const offset = (query.page - 1) * query.pageSize;
    const rows = await this.dataSource.query<
      {
        user_id: string;
        membership_id: string;
        display_name: string | null;
        phone_e164: string;
        status: string;
        enabled_at: Date | null;
        reset_required: boolean | null;
        last_active_at: Date | null;
        created_at: Date;
        roles: string[] | null;
      }[]
    >(
      `SELECT u.id AS user_id, m.id AS membership_id, u.display_name, u.phone_e164, m.status,
              f.enabled_at, f.reset_required, ls.last_active_at, m.created_at,
              (SELECT array_agg(r.code ORDER BY r.code) FROM membership_roles mr JOIN roles r ON r.id = mr.role_id
                WHERE mr.membership_id = m.id) AS roles
         ${base}
        ORDER BY m.created_at ASC, m.id ASC
        LIMIT ${query.pageSize} OFFSET ${offset}`,
      params,
    );
    return {
      items: rows.map((r) => ({
        userId: r.user_id,
        membershipId: r.membership_id,
        displayName: r.display_name,
        phone: maskPhone(r.phone_e164),
        roles: r.roles ?? [],
        status: r.status === 'ACTIVE' && !r.last_active_at ? 'INVITED' : r.status,
        twoStepEnrolled: Boolean(r.enabled_at) && !r.reset_required,
        twoStepResetRequired: Boolean(r.reset_required),
        lastActiveAt: r.last_active_at ? new Date(r.last_active_at).toISOString() : null,
        addedAt: new Date(r.created_at).toISOString(),
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async rolesMatrix(): Promise<RolesMatrix> {
    const roles = await this.dataSource.query<
      {
        code: string;
        name: string;
        scope: string;
        is_privileged: boolean;
        permissions: string[] | null;
      }[]
    >(
      `SELECT r.code, r.name, r.scope, r.is_privileged,
              (SELECT array_agg(rp.permission_code ORDER BY rp.permission_code) FROM role_permissions rp WHERE rp.role_id = r.id) AS permissions
         FROM roles r ORDER BY r.scope, r.code`,
    );
    const permissions = await this.dataSource.query<{ code: string; description: string }[]>(
      'SELECT code, description FROM permissions ORDER BY code',
    );
    return {
      roles: roles.map((r) => ({
        code: r.code,
        name: r.name,
        scope: r.scope,
        isPrivileged: r.is_privileged,
        editable: r.code !== 'SUPER_ADMIN',
        permissions: r.permissions ?? [],
      })),
      permissions,
    };
  }

  async replaceRolePermissions(
    roleCode: string,
    permissionCodes: string[],
    reason: string,
    actorUserId: string,
  ): Promise<RolesMatrix['roles'][number]> {
    if (roleCode === 'SUPER_ADMIN') {
      throw new ConflictException('The Super Admin role cannot be changed');
    }
    await this.dataSource.transaction(async (tx) => {
      const [role] = await tx.query<{ id: string; scope: string }[]>(
        'SELECT id, scope FROM roles WHERE code = $1 FOR UPDATE',
        [roleCode],
      );
      if (!role) throw new NotFoundException('Role not found');
      const known = await tx.query<{ code: string }[]>(
        'SELECT code FROM permissions WHERE code = ANY($1::varchar[])',
        [permissionCodes],
      );
      const unknown = permissionCodes.filter((c) => !known.some((k) => k.code === c));
      if (unknown.length > 0)
        throw new BadRequestException(`Unknown permission(s): ${unknown.join(', ')}`);
      // Platform-wide permissions only mean something on platform roles.
      const misplaced = permissionCodes.filter(
        (c) => c.startsWith('platform.') && role.scope !== 'PLATFORM',
      );
      if (misplaced.length > 0) {
        throw new BadRequestException(
          `Platform permission(s) cannot be given to a ${role.scope} role: ${misplaced.join(', ')}`,
        );
      }
      const before = (
        await tx.query<{ permission_code: string }[]>(
          'SELECT permission_code FROM role_permissions WHERE role_id = $1 ORDER BY permission_code',
          [role.id],
        )
      ).map((r) => r.permission_code);
      await tx.query('DELETE FROM role_permissions WHERE role_id = $1', [role.id]);
      for (const code of permissionCodes) {
        await tx.query('INSERT INTO role_permissions (role_id, permission_code) VALUES ($1, $2)', [
          role.id,
          code,
        ]);
      }
      const after = [...permissionCodes].sort();
      await this.audit.record(
        {
          action: 'role.permissions_replaced',
          entityType: 'role',
          entityId: roleCode,
          actorUserId,
          reason,
          metadata: {
            added: after.filter((c) => !before.includes(c)),
            removed: before.filter((c) => !after.includes(c)),
          },
        },
        tx,
      );
    });
    const matrix = await this.rolesMatrix();
    return matrix.roles.find((r) => r.code === roleCode) as RolesMatrix['roles'][number];
  }

  async resetTwoStep(userId: string, actorUserId: string, reason: string): Promise<void> {
    if (userId === actorUserId) {
      throw new ForbiddenException('You cannot reset your own two-step verification');
    }
    await this.dataSource.transaction(async (tx) => {
      const [user] = await tx.query<{ id: string }[]>('SELECT id FROM users WHERE id = $1', [
        userId,
      ]);
      if (!user) throw new NotFoundException('User not found');
      await this.mfa.reset(userId, actorUserId, reason, 'ADMIN_RESET', tx);
    });
  }

  async createAccessRequest(
    userId: string,
    screenId: string,
    reason: string | null,
  ): Promise<string> {
    return this.dataSource.transaction(async (tx) => {
      const pending = await tx.query<unknown[]>(
        `SELECT 1 FROM access_requests WHERE kind = 'ACCESS' AND user_id = $1 AND screen_id = $2 AND status = 'PENDING'`,
        [userId, screenId],
      );
      if (pending.length > 0)
        throw new ConflictException('You already asked for access to this screen');
      const [row] = await tx.query<{ id: string }[]>(
        `INSERT INTO access_requests (kind, user_id, screen_id, reason) VALUES ('ACCESS', $1, $2, $3) RETURNING id`,
        [userId, screenId, reason],
      );
      await this.audit.record(
        {
          action: 'access_request.created',
          entityType: 'access_request',
          entityId: row.id,
          actorUserId: userId,
          metadata: { screenId },
        },
        tx,
      );
      return row.id;
    });
  }

  /** Public "Can't sign in" request. Always answers the same, whether or not the number exists. */
  async createRecoveryRequest(phone: string, reason: string): Promise<void> {
    await this.dataSource.transaction(async (tx) => {
      const [{ open }] = await tx.query<{ open: number }[]>(
        `SELECT count(*)::int AS open FROM access_requests WHERE kind = 'RECOVERY' AND phone_e164 = $1 AND status = 'PENDING'`,
        [phone],
      );
      if (open >= MAX_PENDING_RECOVERY_PER_PHONE) return;
      const [user] = await tx.query<{ id: string }[]>(
        'SELECT id FROM users WHERE phone_e164 = $1',
        [phone],
      );
      const [row] = await tx.query<{ id: string }[]>(
        `INSERT INTO access_requests (kind, user_id, phone_e164, reason) VALUES ('RECOVERY', $1, $2, $3) RETURNING id`,
        [user?.id ?? null, phone, reason],
      );
      await this.audit.record(
        {
          action: 'recovery_request.created',
          entityType: 'access_request',
          entityId: row.id,
          actorUserId: null,
          metadata: { knownUser: Boolean(user) },
        },
        tx,
      );
    });
  }

  async listAccessRequests(query: AccessRequestQuery): Promise<AccessRequestPage> {
    const params: unknown[] = [];
    const where: string[] = ['true'];
    if (query.kind) {
      params.push(query.kind);
      where.push(`a.kind = $${params.length}`);
    }
    if (query.status) {
      params.push(query.status);
      where.push(`a.status = $${params.length}`);
    }
    const [{ total }] = await this.dataSource.query<{ total: number }[]>(
      `SELECT count(*)::int AS total FROM access_requests a WHERE ${where.join(' AND ')}`,
      params,
    );
    const rows = await this.dataSource.query<
      {
        id: string;
        kind: string;
        user_id: string | null;
        display_name: string | null;
        phone: string | null;
        screen_id: string | null;
        reason: string | null;
        status: string;
        decided_at: Date | null;
        decision_reason: string | null;
        created_at: Date;
      }[]
    >(
      `SELECT a.id, a.kind, a.user_id, u.display_name, COALESCE(u.phone_e164, a.phone_e164) AS phone,
              a.screen_id, a.reason, a.status, a.decided_at, a.decision_reason, a.created_at
         FROM access_requests a LEFT JOIN users u ON u.id = a.user_id
        WHERE ${where.join(' AND ')}
        ORDER BY a.created_at DESC, a.id
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
      params,
    );
    return {
      items: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        userId: r.user_id,
        displayName: r.display_name,
        phone: r.phone ? maskPhone(r.phone) : '****',
        screenId: r.screen_id,
        reason: r.reason,
        status: r.status,
        decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
        decisionReason: r.decision_reason,
        createdAt: new Date(r.created_at).toISOString(),
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async decideAccessRequest(
    id: string,
    body: AccessRequestDecisionDto,
    actorUserId: string,
  ): Promise<void> {
    const request = await this.dataSource.transaction(async (tx) => {
      const [row] = await tx.query<
        { id: string; kind: 'ACCESS' | 'RECOVERY'; user_id: string | null; status: string }[]
      >('SELECT id, kind, user_id, status FROM access_requests WHERE id = $1 FOR UPDATE', [id]);
      if (!row) throw new NotFoundException('Request not found');
      if (row.status !== 'PENDING') throw new ConflictException('This request was already decided');
      if (row.user_id === actorUserId)
        throw new ForbiddenException('You cannot decide your own request');
      if (body.roleCodes?.length && row.kind !== 'ACCESS') {
        throw new BadRequestException('roleCodes apply to access requests only');
      }
      const status = body.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      await tx.query(
        `UPDATE access_requests SET status = $2, decided_by_user_id = $3, decided_at = now(), decision_reason = $4 WHERE id = $1`,
        [id, status, actorUserId, body.reason],
      );
      if (status === 'APPROVED' && row.kind === 'RECOVERY' && row.user_id) {
        await this.mfa.reset(row.user_id, actorUserId, body.reason, 'RECOVERY', tx);
      }
      await this.audit.record(
        {
          action: `access_request.${status.toLowerCase()}`,
          entityType: 'access_request',
          entityId: id,
          actorUserId,
          reason: body.reason,
          metadata: { kind: row.kind, roles: body.roleCodes ?? [] },
        },
        tx,
      );
      return row;
    });

    // Granting roles reuses the membership rules (own membership, role scope, audit).
    if (
      body.decision === 'APPROVE' &&
      request.kind === 'ACCESS' &&
      request.user_id &&
      body.roleCodes?.length
    ) {
      const platformId = await this.platformOrganizationId();
      const [membership] = await this.dataSource.query<{ id: string; roles: string[] | null }[]>(
        `SELECT m.id, (SELECT array_agg(r.code) FROM membership_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.membership_id = m.id) AS roles
           FROM organization_memberships m WHERE m.organization_id = $1 AND m.user_id = $2 AND m.status = 'ACTIVE'`,
        [platformId, request.user_id],
      );
      if (!membership) throw new ConflictException('The person has no active staff membership');
      const roles = [...new Set([...(membership.roles ?? []), ...body.roleCodes])];
      await this.memberships.updateMember(
        platformId,
        membership.id,
        { roles, reason: body.reason },
        actorUserId,
      );
    }
  }
}
