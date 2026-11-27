import { ConfigService } from '@nestjs/config';
import { EnvironmentVariables, NodeEnvironment } from './env.validation';

/** Strongly typed ConfigService. `true` means validated values are never undefined. */
export type AppConfigService = ConfigService<EnvironmentVariables, true>;

/**
 * Swagger is enabled by default in development and test only. Staging and
 * production must opt in explicitly with SWAGGER_ENABLED=true.
 */
export function isSwaggerEnabled(env: Pick<EnvironmentVariables, 'NODE_ENV' | 'SWAGGER_ENABLED'>) {
  if (env.SWAGGER_ENABLED !== undefined) {
    return env.SWAGGER_ENABLED;
  }
  return env.NODE_ENV === NodeEnvironment.Development || env.NODE_ENV === NodeEnvironment.Test;
}

/** Parses the comma-separated CORS_ORIGINS value into a clean list. */
export function parseCorsOrigins(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}
