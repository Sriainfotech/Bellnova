import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Permission, Role } from './role.entity';
import { RolesService } from './roles.service';

/** Owns `roles`, `permissions` and `role_permissions` (seeded by migration). */
@Module({
  imports: [TypeOrmModule.forFeature([Role, Permission])],
  providers: [RolesService],
  exports: [RolesService],
})
export class RolesModule {}
