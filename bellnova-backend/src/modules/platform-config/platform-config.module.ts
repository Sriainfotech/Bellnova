import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PlatformConfigController } from './platform-config.controller';
import { PlatformConfigService } from './platform-config.service';

/** Owns `service_zones`, `platform_settings` and `config_change_requests` (Phase 3). */
@Module({
  imports: [AuditModule],
  controllers: [PlatformConfigController],
  providers: [PlatformConfigService],
  exports: [PlatformConfigService],
})
export class PlatformConfigModule {}
