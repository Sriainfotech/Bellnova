import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { IamController } from './iam.controller';
import { IamService } from './iam.service';

/** Staff access management (Admin console A-08, AU-03, AU-12). Depends on auth, organizations, audit. */
@Module({
  imports: [AuthModule, OrganizationsModule, AuditModule],
  controllers: [IamController],
  providers: [IamService],
})
export class IamModule {}
