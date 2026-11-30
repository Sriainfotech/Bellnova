import 'reflect-metadata';
import { ConsoleLogger, Logger, type LogLevel } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { API_PREFIX, configureApp } from './bootstrap/configure-app';
import type { AppConfigService } from './config/config.helpers';
import { LOG_LEVELS } from './config/env.validation';
import { configureRealtime } from './modules/realtime/realtime.adapter';

/** Returns the configured level and every level more severe than it. */
function enabledLogLevels(level: LogLevel): LogLevel[] {
  return LOG_LEVELS.slice(0, LOG_LEVELS.indexOf(level) + 1);
}

async function bootstrap(): Promise<void> {
  // rawBody: payment webhooks verify signatures over the exact bytes received.
  const app = await NestFactory.create(AppModule, { bufferLogs: true, rawBody: true });
  const config = app.get<AppConfigService>(ConfigService);

  app.useLogger(
    new ConsoleLogger({
      json: config.get('LOG_FORMAT', { infer: true }) === 'json',
      logLevels: enabledLogLevels(config.get('LOG_LEVEL', { infer: true })),
    }),
  );

  configureApp(app);
  await configureRealtime(app);

  const port = config.get('PORT', { infer: true });
  await app.listen(port);
  Logger.log(
    `Bellnova backend listening on port ${port} (/${API_PREFIX}) in ${config.get('NODE_ENV', { infer: true })} mode`,
    'Bootstrap',
  );
}

bootstrap().catch((error: unknown) => {
  // The logger may not be initialised yet, so write directly to stderr.
  // Config validation errors list variable names only, never their values.
  process.stderr.write(
    `Fatal: application failed to start: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
