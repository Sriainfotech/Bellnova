import { Module } from '@nestjs/common';
import { AccessControlModule } from '../access-control/access-control.module';
import { AuthModule } from '../auth/auth.module';
import { UsersModule } from '../users/users.module';
import { RealtimeRedisClients } from './realtime.adapter';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';

/** Socket.IO real-time channel (decision M5-D4). */
@Module({
  imports: [AuthModule, UsersModule, AccessControlModule],
  providers: [RealtimeGateway, RealtimeService, RealtimeRedisClients],
  exports: [RealtimeService, RealtimeRedisClients],
})
export class RealtimeModule {}
