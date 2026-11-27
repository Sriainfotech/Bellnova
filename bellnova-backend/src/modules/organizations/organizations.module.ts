import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { RolesModule } from '../roles/roles.module';
import { UsersModule } from '../users/users.module';
import { MembershipsService } from './memberships.service';
import { Membership, Organization } from './organization.entity';
import { OrganizationsController } from './organizations.controller';
import { OrganizationsService } from './organizations.service';

/** Owns `organizations`, `organization_memberships` and `membership_roles`. */
@Module({
  imports: [
    TypeOrmModule.forFeature([Organization, Membership]),
    UsersModule,
    RolesModule,
    AuditModule,
  ],
  controllers: [OrganizationsController],
  providers: [OrganizationsService, MembershipsService],
  exports: [OrganizationsService, MembershipsService],
})
export class OrganizationsModule {}
