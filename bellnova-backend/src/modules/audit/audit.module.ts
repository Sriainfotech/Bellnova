import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditLog } from './audit-log.entity';
import {
  AuditController,
  AuditIntegrityController,
  AuditSearchController,
} from './audit.controller';
import { AuditService } from './audit.service';

/** Owns the append-only `audit_logs` table. */
@Module({
  imports: [TypeOrmModule.forFeature([AuditLog])],
  controllers: [AuditController, AuditIntegrityController, AuditSearchController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
