import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/**
 * Read model for authorisation decisions.
 *
 * This is the one place that reads across memberships, roles and permissions
 * (owned by the organizations and roles modules) to answer "what may this user
 * do here?". It only reads, and only ACTIVE memberships of ACTIVE organisations
 * count.
 */
@Injectable()
export class AccessControlService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async getOrganizationPermissions(userId: string, organizationId: string): Promise<Set<string>> {
    const rows = await this.dataSource.query<{ code: string }[]>(
      `SELECT DISTINCT rp.permission_code AS code
         FROM organization_memberships m
         JOIN organizations o     ON o.id = m.organization_id AND o.status = 'ACTIVE'
         JOIN membership_roles mr ON mr.membership_id = m.id
         JOIN role_permissions rp ON rp.role_id = mr.role_id
        WHERE m.user_id = $1 AND m.organization_id = $2 AND m.status = 'ACTIVE'`,
      [userId, organizationId],
    );
    return new Set(rows.map((r) => r.code));
  }

  async getPlatformPermissions(userId: string): Promise<Set<string>> {
    const rows = await this.dataSource.query<{ code: string }[]>(
      `SELECT DISTINCT rp.permission_code AS code
         FROM organization_memberships m
         JOIN organizations o     ON o.id = m.organization_id AND o.status = 'ACTIVE' AND o.type = 'PLATFORM'
         JOIN membership_roles mr ON mr.membership_id = m.id
         JOIN role_permissions rp ON rp.role_id = mr.role_id
        WHERE m.user_id = $1 AND m.status = 'ACTIVE'`,
      [userId],
    );
    return new Set(rows.map((r) => r.code));
  }

  async organizationExists(organizationId: string): Promise<boolean> {
    const rows = await this.dataSource.query<unknown[]>(
      'SELECT 1 FROM organizations WHERE id = $1',
      [organizationId],
    );
    return rows.length > 0;
  }
}
