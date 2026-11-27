import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { AppConfigService } from '../config/config.helpers';
import { buildTypeOrmOptions } from './typeorm-options';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: AppConfigService) => ({
        ...buildTypeOrmOptions({
          DATABASE_HOST: config.get('DATABASE_HOST', { infer: true }),
          DATABASE_PORT: config.get('DATABASE_PORT', { infer: true }),
          DATABASE_NAME: config.get('DATABASE_NAME', { infer: true }),
          DATABASE_USER: config.get('DATABASE_USER', { infer: true }),
          DATABASE_PASSWORD: config.get('DATABASE_PASSWORD', { infer: true }),
          DATABASE_SSL: config.get('DATABASE_SSL', { infer: true }),
          DATABASE_LOGGING: config.get('DATABASE_LOGGING', { infer: true }),
          DATABASE_MIGRATIONS_RUN: config.get('DATABASE_MIGRATIONS_RUN', { infer: true }),
        }),
        // Entities are registered by each feature module via forFeature().
        entities: [],
        autoLoadEntities: true,
        retryAttempts: config.get('DATABASE_CONNECT_RETRY_ATTEMPTS', { infer: true }),
        retryDelay: 3000,
      }),
    }),
  ],
})
export class DatabaseModule {}
