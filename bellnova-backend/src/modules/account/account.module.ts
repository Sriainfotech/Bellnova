import { Module } from '@nestjs/common';
import { AccessControlModule } from '../access-control/access-control.module';
import { AuthModule } from '../auth/auth.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { UsersModule } from '../users/users.module';
import { AccountController } from './account.controller';

/** Self-service endpoints for the signed-in user (/users/me). */
@Module({
  imports: [AccessControlModule, UsersModule, OrganizationsModule, AuthModule],
  controllers: [AccountController],
})
export class AccountModule {}
