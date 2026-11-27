import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { Organization } from './organization.entity';

@Injectable()
export class OrganizationsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  async create(
    name: string,
    type: 'HOSPITAL' | 'FLEET_PARTNER',
    actorUserId: string,
  ): Promise<Organization> {
    return this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(Organization);
      const organization = await repo.save(repo.create({ name: name.trim(), type }));
      await this.audit.record(
        {
          action: 'organization.created',
          entityType: 'organization',
          entityId: organization.id,
          organizationId: organization.id,
          actorUserId,
          metadata: { organizationType: type },
        },
        tx,
      );
      return organization;
    });
  }

  async getById(id: string): Promise<Organization> {
    const organization = await this.dataSource
      .getRepository(Organization)
      .findOne({ where: { id } });
    if (!organization) throw new NotFoundException('Organization not found');
    return organization;
  }
}
