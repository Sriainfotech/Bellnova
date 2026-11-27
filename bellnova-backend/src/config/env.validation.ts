import { plainToInstance, Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

export enum NodeEnvironment {
  Development = 'development',
  Test = 'test',
  Staging = 'staging',
  Production = 'production',
}

/** Environments in which development conveniences must never be enabled. */
export const DEPLOYED_ENVIRONMENTS: readonly NodeEnvironment[] = [
  NodeEnvironment.Staging,
  NodeEnvironment.Production,
];

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'log', 'debug', 'verbose'] as const;
export type LogLevelName = (typeof LOG_LEVELS)[number];

/**
 * Converts common string representations of booleans. Anything that is not an
 * explicit "true"/"false" string or boolean is returned unchanged so that
 * `@IsBoolean` reports it as invalid instead of silently coercing it.
 */
const toBoolean = ({ value }: { value: unknown }): unknown => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalised = value.trim().toLowerCase();
    if (normalised === 'true') return true;
    if (normalised === 'false') return false;
  }
  return value;
};

const toInt = ({ value }: { value: unknown }): unknown => {
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    return Number.parseInt(value.trim(), 10);
  }
  return value;
};

/** Treat empty strings (e.g. `REDIS_PASSWORD=`) as "not set". */
const emptyToUndefined = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

/**
 * Schema for every environment variable the backend reads.
 *
 * The application refuses to start if this validation fails, so that a
 * misconfigured deployment fails fast instead of running in an unsafe state.
 */
export class EnvironmentVariables {
  @IsEnum(NodeEnvironment)
  NODE_ENV: NodeEnvironment = NodeEnvironment.Development;

  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 3000;

  /** Comma-separated list of allowed browser origins. Empty disables CORS. */
  @IsOptional()
  @IsString()
  CORS_ORIGINS?: string;

  @Transform(toBoolean)
  @IsOptional()
  @IsBoolean()
  SWAGGER_ENABLED?: boolean;

  @IsIn(['json', 'pretty'])
  LOG_FORMAT: 'json' | 'pretty' = 'pretty';

  @IsIn(LOG_LEVELS)
  LOG_LEVEL: LogLevelName = 'log';

  // --- PostgreSQL / PostGIS -------------------------------------------------
  @IsString()
  @MinLength(1)
  DATABASE_HOST!: string;

  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(65535)
  DATABASE_PORT: number = 5432;

  @IsString()
  @MinLength(1)
  DATABASE_NAME!: string;

  @IsString()
  @MinLength(1)
  DATABASE_USER!: string;

  @IsString()
  @MinLength(1)
  DATABASE_PASSWORD!: string;

  @Transform(toBoolean)
  @IsBoolean()
  DATABASE_SSL: boolean = false;

  @Transform(toBoolean)
  @IsBoolean()
  DATABASE_LOGGING: boolean = false;

  /** Run pending migrations automatically on application start. */
  @Transform(toBoolean)
  @IsBoolean()
  DATABASE_MIGRATIONS_RUN: boolean = false;

  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(100)
  DATABASE_CONNECT_RETRY_ATTEMPTS: number = 5;

  // --- Redis ----------------------------------------------------------------
  @IsString()
  @MinLength(1)
  REDIS_HOST!: string;

  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(65535)
  REDIS_PORT: number = 6379;

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  REDIS_PASSWORD?: string;

  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(15)
  REDIS_DB: number = 0;

  @Transform(toBoolean)
  @IsBoolean()
  REDIS_TLS: boolean = false;
}

/** Placeholder fragments used in example files that must never reach a deployed environment. */
const PLACEHOLDER_MARKERS = ['change_me', 'changeme', 'example', 'password'];

const looksLikePlaceholder = (value: string | undefined): boolean =>
  value === undefined || PLACEHOLDER_MARKERS.some((marker) => value.toLowerCase().includes(marker));

/**
 * Validates the raw environment and returns a typed configuration object.
 * Used by `ConfigModule.forRoot({ validate })` and by the TypeORM CLI data source.
 *
 * Error messages name the offending variables but never echo their values.
 */
export function validateEnvironment(raw: Record<string, unknown>): EnvironmentVariables {
  const config = plainToInstance(EnvironmentVariables, raw, {
    exposeDefaultValues: true,
  });

  const errors = validateSync(config, { skipMissingProperties: false });
  const problems = errors.map(
    (error) => `${error.property}: ${Object.keys(error.constraints ?? {}).join(', ')}`,
  );

  if (DEPLOYED_ENVIRONMENTS.includes(config.NODE_ENV)) {
    if (looksLikePlaceholder(config.DATABASE_PASSWORD) || config.DATABASE_PASSWORD.length < 16) {
      problems.push(
        'DATABASE_PASSWORD: must be a real secret of at least 16 characters in staging/production',
      );
    }
    if (looksLikePlaceholder(config.REDIS_PASSWORD)) {
      problems.push('REDIS_PASSWORD: must be set to a real secret in staging/production');
    }
    if (!config.DATABASE_SSL) {
      problems.push('DATABASE_SSL: must be true in staging/production');
    }
    if (config.LOG_FORMAT !== 'json') {
      problems.push('LOG_FORMAT: must be "json" in staging/production');
    }
  }

  if (problems.length > 0) {
    throw new Error(`Invalid environment configuration:\n  - ${problems.join('\n  - ')}`);
  }

  return config;
}
