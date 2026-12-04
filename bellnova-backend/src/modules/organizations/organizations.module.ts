import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditModule } from '../audit/audit.module';
import { RolesModule } from '../roles/roles.module';
import { UsersModule } from '../users/users.module';
import { HospitalsController } from './hospitals.controller';
import { HospitalsService } from './hospitals.service';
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
  controllers: [OrganizationsController, HospitalsController],
  providers: [OrganizationsService, MembershipsService, HospitalsService],
  exports: [OrganizationsService, MembershipsService, HospitalsService],
})
export class OrganizationsModule {}
