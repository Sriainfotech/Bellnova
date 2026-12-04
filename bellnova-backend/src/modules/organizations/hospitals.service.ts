import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { maskPhone } from '../users/phone';
import type { DepartmentResponse, HospitalListQuery, HospitalResponse } from './dto/hospitals.dto';
import { Organization, type OrganizationStatus } from './organization.entity';
import {
  checkStatusChange,
  normaliseDepartmentName,
  STATUS_CHANGE_MESSAGES,
  type RequestedStatus,
} from './organization-rules';

const likePattern = (q: string): string => `%${q.trim().replace(/[\\%_]/g, '\\$&')}%`;

const HOSPITAL_SELECT = `SELECT o.id, o.name, o.status, o.created_at,
              COALESCE((SELECT json_agg(json_build_object('id', d.id, 'name', d.name) ORDER BY lower(d.name))
                          FROM hospital_departments d WHERE d.organization_id = o.id), '[]'::json) AS departments,
              COALESCE((SELECT json_agg(json_build_object('membershipId', m.id, 'displayName', u.display_name,
                                                          'phone', u.phone_e164, 'status', m.status)
                                        ORDER BY m.created_at)
                          FROM organization_memberships m
                          JOIN users u ON u.id = m.user_id
                          JOIN membership_roles mr ON mr.membership_id = m.id
                          JOIN roles r ON r.id = mr.role_id AND r.code = 'HOSPITAL_ADMIN'
                         WHERE m.organization_id = o.id AND m.status <> 'REVOKED'), '[]'::json) AS admins
         FROM organizations o`;

interface HospitalRow {
  id: string;
  name: string;
  status: OrganizationStatus;
  created_at: Date;
  departments: { id: string; name: string }[];
  admins: {
    membershipId: string;
    displayName: string | null;
    phone: string;
    status: string;
  }[];
}

/** Hospitals as the Admin Console sees them: departments and portal admins included (D-12). */
@Injectable()
export class HospitalsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: HospitalListQuery,
  ): Promise<{ items: HospitalResponse[]; page: number; pageSize: number; total: number }> {
    const params: unknown[] = [];
    const where = [`o.type = 'HOSPITAL'`];
    if (query.status) {
      params.push(query.status);
      where.push(`o.status = $${params.length}`);
    }
    if (query.q?.trim()) {
      params.push(likePattern(query.q));
      where.push(`o.name ILIKE $${params.length}`);
    }
    const condition = where.join(' AND ');

    const [{ total }] = await this.dataSource.query<{ total: number }[]>(
      `SELECT count(*)::int AS total FROM organizations o WHERE ${condition}`,
      params,
    );
    const rows = await this.dataSource.query<HospitalRow[]>(
      `${HOSPITAL_SELECT}
        WHERE ${condition}
        ORDER BY o.created_at DESC, o.id
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`,
      params,
    );
    return {
      items: rows.map((r) => this.toResponse(r)),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  /** One hospital with its departments and portal admins (A-03.2). */
  async get(organizationId: string): Promise<HospitalResponse> {
    const [row] = await this.dataSource.query<HospitalRow[]>(
      `${HOSPITAL_SELECT} WHERE o.type = 'HOSPITAL' AND o.id = $1`,
      [organizationId],
    );
    if (!row) throw new NotFoundException('Hospital not found');
    return this.toResponse(row);
  }

  async listDepartments(organizationId: string): Promise<DepartmentResponse[]> {
    await this.requireOrganization(organizationId);
    return this.dataSource.query<DepartmentResponse[]>(
      `SELECT id, name FROM hospital_departments WHERE organization_id = $1 ORDER BY lower(name)`,
      [organizationId],
    );
  }

  async addDepartment(
    organizationId: string,
    rawName: string,
    actorUserId: string,
  ): Promise<DepartmentResponse> {
    const name = normaliseDepartmentName(rawName);
    if (!name) throw new BadRequestException('name is required');
    return this.dataSource.transaction(async (tx) => {
      const org = await tx.getRepository(Organization).findOne({ where: { id: organizationId } });
      if (!org) throw new NotFoundException('Organization not found');
      if (org.type !== 'HOSPITAL') {
        throw new BadRequestException('Departments belong to hospitals');
      }
      const duplicate = await tx.query<unknown[]>(
        `SELECT 1 FROM hospital_departments WHERE organization_id = $1 AND lower(name) = lower($2)`,
        [organizationId, name],
      );
      if (duplicate.length > 0) {
        throw new ConflictException('This hospital already has a department with that name');
      }
      const [department] = await tx.query<DepartmentResponse[]>(
        `INSERT INTO hospital_departments (organization_id, name, created_by_user_id)
         VALUES ($1, $2, $3) RETURNING id, name`,
        [organizationId, name, actorUserId],
      );
      await this.audit.record(
        {
          action: 'hospital.department_added',
          entityType: 'hospital_department',
          entityId: department.id,
          organizationId,
          actorUserId,
          reason: 'Department added in the Admin Console',
          metadata: { departmentName: name },
        },
        tx,
      );
      return department;
    });
  }

  /** Activate or suspend an organisation. Every change carries a reason and is audited. */
  async changeStatus(
    organizationId: string,
    requested: RequestedStatus,
    reason: string,
    actorUserId: string,
  ): Promise<Organization> {
    const trimmed = reason.trim();
    if (!trimmed) throw new BadRequestException('reason is required');
    return this.dataSource.transaction(async (tx) => {
      const locked = await tx.query<{ id: string }[]>(
        'SELECT id FROM organizations WHERE id = $1 FOR UPDATE',
        [organizationId],
      );
      if (locked.length === 0) throw new NotFoundException('Organization not found');
      const org = await tx
        .getRepository(Organization)
        .findOneOrFail({ where: { id: organizationId } });

      const [{ admins }] = await tx.query<{ admins: number }[]>(
        `SELECT count(DISTINCT m.id)::int AS admins
           FROM organization_memberships m
           JOIN membership_roles mr ON mr.membership_id = m.id
           JOIN roles r ON r.id = mr.role_id AND r.code = 'HOSPITAL_ADMIN'
          WHERE m.organization_id = $1 AND m.status = 'ACTIVE'`,
        [organizationId],
      );
      const problem = checkStatusChange({
        type: org.type,
        current: org.status,
        requested,
        activeHospitalAdmins: admins,
      });
      if (problem) {
        throw new ConflictException(STATUS_CHANGE_MESSAGES[problem]);
      }

      const previousStatus = org.status;
      org.status = requested;
      await tx.getRepository(Organization).save(org);
      await this.audit.record(
        {
          action: 'organization.status_changed',
          entityType: 'organization',
          entityId: org.id,
          organizationId: org.id,
          actorUserId,
          reason: trimmed,
          metadata: { previousStatus, status: requested },
        },
        tx,
      );
      return org;
    });
  }

  private async requireOrganization(organizationId: string): Promise<void> {
    const rows = await this.dataSource.query<unknown[]>(
      'SELECT 1 FROM organizations WHERE id = $1',
      [organizationId],
    );
    if (rows.length === 0) throw new NotFoundException('Organization not found');
  }

  private toResponse(row: HospitalRow): HospitalResponse {
    return {
      id: row.id,
      name: row.name,
      status: row.status,
      createdAt: new Date(row.created_at).toISOString(),
      departments: row.departments,
      admins: row.admins.map((a) => ({
        membershipId: a.membershipId,
        displayName: a.displayName,
        phone: maskPhone(a.phone),
        status: a.status,
      })),
    };
  }
}
