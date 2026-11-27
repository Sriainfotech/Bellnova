import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { UsersModule } from '../users/users.module';
import { AccountController } from './account.controller';

/** Self-service endpoints for the signed-in user (/users/me). */
@Module({
  imports: [UsersModule, OrganizationsModule],
  controllers: [AccountController],
})
export class AccountModule {}
