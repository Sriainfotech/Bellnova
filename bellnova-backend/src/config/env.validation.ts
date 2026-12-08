import { plainToInstance, Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsTimeZone,
  IsUrl,
  Matches,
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

export const NOTIFICATION_PROVIDERS = ['none', 'development'] as const;
export type NotificationProviderName = (typeof NOTIFICATION_PROVIDERS)[number];

export const PAYMENT_PROVIDERS = ['none', 'test'] as const;
export type PaymentProviderName = (typeof PAYMENT_PROVIDERS)[number];
export const PAYOUT_PROVIDERS = ['none', 'test'] as const;
export type PayoutProviderName = (typeof PAYOUT_PROVIDERS)[number];

export const OTP_PROVIDERS = ['development'] as const;
export type OtpProviderName = (typeof OTP_PROVIDERS)[number];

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

  // --- Authentication ---------------------------------------------------------
  /** HMAC secret for signing access tokens (JWT, HS256). */
  @IsString()
  @MinLength(32)
  AUTH_ACCESS_TOKEN_SECRET!: string;

  @Transform(toInt)
  @IsInt()
  @Min(60)
  @Max(3600)
  AUTH_ACCESS_TOKEN_TTL_SECONDS: number = 900;

  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(90)
  AUTH_REFRESH_TOKEN_TTL_DAYS: number = 30;

  // --- OTP (policy values are configuration pending client decision OQ-004) ---
  /**
   * OTP delivery adapter. Only `development` exists today; it is refused in
   * staging/production, so a deployed system cannot start until a real SMS
   * provider adapter is implemented (OQ-004).
   */
  @IsIn(OTP_PROVIDERS)
  OTP_PROVIDER!: OtpProviderName;

  /** HMAC secret used to hash OTP codes before they are stored. */
  @IsString()
  @MinLength(32)
  OTP_HASH_SECRET!: string;

  @Transform(toInt)
  @IsInt()
  @Min(4)
  @Max(8)
  OTP_LENGTH: number = 6;

  @Transform(toInt)
  @IsInt()
  @Min(60)
  @Max(900)
  OTP_TTL_SECONDS: number = 300;

  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(10)
  OTP_MAX_VERIFY_ATTEMPTS: number = 5;

  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(600)
  OTP_RESEND_COOLDOWN_SECONDS: number = 60;

  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(50)
  OTP_MAX_REQUESTS_PER_HOUR: number = 5;

  /** Fixed code accepted by the development OTP adapter. Development/test only. */
  @Transform(emptyToUndefined)
  @IsOptional()
  @Matches(/^\d{4,8}$/)
  DEV_OTP_CODE?: string;

  // --- Object storage (S3-compatible) -------------------------------------------
  /** Custom S3 endpoint (SeaweedFS/MinIO/other). Empty = AWS S3. */
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true })
  STORAGE_ENDPOINT?: string;

  @IsString()
  @MinLength(1)
  STORAGE_REGION: string = 'us-east-1';

  /** S3 bucket naming rules: 3-63 lowercase letters, digits, dots and hyphens. */
  @Matches(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/)
  STORAGE_BUCKET!: string;

  @IsString()
  @MinLength(1)
  STORAGE_ACCESS_KEY_ID!: string;

  @IsString()
  @MinLength(1)
  STORAGE_SECRET_ACCESS_KEY!: string;

  @Transform(toBoolean)
  @IsBoolean()
  STORAGE_FORCE_PATH_STYLE: boolean = false;

  /** Create the bucket at startup. Development/test convenience only. */
  @Transform(toBoolean)
  @IsBoolean()
  STORAGE_CREATE_BUCKET: boolean = false;

  /** Request server-side encryption (AES256) for every stored object. */
  @Transform(toBoolean)
  @IsBoolean()
  STORAGE_SERVER_SIDE_ENCRYPTION: boolean = false;

  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(50)
  STORAGE_MAX_UPLOAD_MB: number = 10;

  // --- Compliance -------------------------------------------------------------
  /** IANA time zone in which document expiry dates are evaluated. */
  @IsString()
  @IsTimeZone()
  COMPLIANCE_TIMEZONE: string = 'Asia/Kolkata';

  /** Minutes between automatic expiry sweeps. 0 disables the scheduler. */
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(1440)
  COMPLIANCE_EXPIRY_SWEEP_INTERVAL_MINUTES: number = 60;

  /** Minutes between checks for IST days that still need their analytics rollup (P6-D3). 0 disables the scheduler. */
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(1440)
  ANALYTICS_ROLLUP_INTERVAL_MINUTES: number = 60;

  // --- Dispatch (defaults pending client confirmation, OQ-019) ----------------
  /** Seconds a crew has to accept an offer before it moves to the next ambulance. */
  @Transform(toInt)
  @IsInt()
  @Min(10)
  @Max(600)
  DISPATCH_OFFER_TIMEOUT_SECONDS: number = 60;

  /** A vehicle whose last location is older than this is not offered jobs. */
  @Transform(toInt)
  @IsInt()
  @Min(30)
  @Max(1800)
  DISPATCH_LOCATION_STALE_SECONDS: number = 120;

  /** Maximum straight-line distance from pickup for automatic offers. */
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(500)
  DISPATCH_MAX_RADIUS_KM: number = 50;

  /** How often expired offers are processed. 0 disables the in-process timer. */
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(60)
  DISPATCH_TIMEOUT_CHECK_INTERVAL_SECONDS: number = 5;

  /** Comma-separated public emergency numbers shown when no ambulance is found (DRD §3.3, §10). */
  @Matches(/^\d{3,8}(,\d{3,8})*$/)
  PUBLIC_EMERGENCY_NUMBERS: string = '112,108';

  // --- Payments (no real gateway yet, decision M4-D1) -------------------------
  /**
   * Payment gateway adapter for webhooks. `none` disables gateway webhooks;
   * `test` is a development-only HMAC provider, refused in staging/production.
   */
  @IsIn(PAYMENT_PROVIDERS)
  PAYMENT_PROVIDER: PaymentProviderName = 'none';

  /**
   * Bank payout adapter for settlement cycles (D-21, P5-D7). `none` means a cycle cannot be paid through the
   * adapter; `test` is a development-only mock, refused in staging/production.
   */
  @IsIn(PAYOUT_PROVIDERS)
  PAYOUT_PROVIDER: PayoutProviderName = 'none';

  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MinLength(32)
  PAYMENT_TEST_WEBHOOK_SECRET?: string;

  // --- Notifications and real-time (Milestone 5) ------------------------------
  /** SMS adapter. `development` records messages in the outbox only (refused in staging/production). */
  @IsIn(NOTIFICATION_PROVIDERS)
  NOTIFICATIONS_SMS_PROVIDER: NotificationProviderName = 'none';

  /** Push adapter. `development` records messages in the outbox only (refused in staging/production). */
  @IsIn(NOTIFICATION_PROVIDERS)
  NOTIFICATIONS_PUSH_PROVIDER: NotificationProviderName = 'none';

  /** Email adapter (D-15). `development` records messages in the outbox only (refused in staging/production). */
  @IsIn(NOTIFICATION_PROVIDERS)
  NOTIFICATIONS_EMAIL_PROVIDER: NotificationProviderName = 'none';

  /** How often new events are turned into notifications. 0 disables the timer. */
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(60000)
  NOTIFICATIONS_PROCESS_INTERVAL_MS: number = 1000;

  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(20)
  NOTIFICATIONS_MAX_ATTEMPTS: number = 5;

  /** Days before expiry on which fleet owners are reminded (OQ-018). */
  @Matches(/^\d{1,3}(,\d{1,3})*$/)
  NOTIFICATIONS_EXPIRY_REMINDER_DAYS: string = '30,7,1';

  /** Use the Redis adapter so real-time events reach clients on every server. */
  @Transform(toBoolean)
  @IsBoolean()
  REALTIME_REDIS_ADAPTER: boolean = true;

  // --- Incidents, complaints and escalation (Milestone 6; defaults pending OQ-022) ---
  /** Minutes before an unacknowledged CRITICAL incident escalates. */
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(240)
  INCIDENT_ACK_MINUTES_CRITICAL: number = 5;

  /** Minutes before an unacknowledged HIGH incident escalates. */
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(1440)
  INCIDENT_ACK_MINUTES_HIGH: number = 15;

  /** How often overdue incidents are escalated. 0 disables the timer. */
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(3600)
  INCIDENT_ESCALATION_CHECK_SECONDS: number = 30;

  /** Minutes after which an assigned ambulance that has not arrived is shown as late. */
  @Transform(toInt)
  @IsInt()
  @Min(0)
  @Max(1440)
  ESCALATION_LATE_ARRIVAL_MINUTES: number = 30;

  /** Ratings at or below this value alert supervisors. */
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(4)
  FEEDBACK_LOW_RATING_THRESHOLD: number = 2;

  // --- Admin / Finance Console (Phase 1; ADR-004, ADR-009) ---------------------------
  /** Require a second factor (TOTP) for privileged roles. Must be true in staging/production (OQ-007). */
  @Transform(toBoolean)
  @IsBoolean()
  MFA_ENFORCED: boolean = false;

  /** 32 random bytes, base64. Encrypts TOTP secrets (AES-256-GCM). Required when MFA_ENFORCED=true. */
  @Transform(({ value }: { value: unknown }) => (value === '' ? undefined : value))
  @IsOptional()
  @Matches(/^[A-Za-z0-9+/]{43}=$/, { message: 'MFA_ENCRYPTION_KEY must be 32 bytes, base64' })
  MFA_ENCRYPTION_KEY?: string;

  /** A different person must approve tariff publishes, configuration changes and payouts (D-14). */
  @Transform(toBoolean)
  @IsBoolean()
  MAKER_CHECKER_ENABLED: boolean = false;

  /** Minutes without activity before the admin console signs out. PLACEHOLDER pending OQ-023 #2. */
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(720)
  ADMIN_IDLE_TIMEOUT_MINUTES: number = 30;

  /** Minutes a revealed sensitive document stays unmasked for the reviewer. PLACEHOLDER pending OQ-018 (P2-D2). */
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(240)
  DOCUMENT_REVEAL_MINUTES: number = 10;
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
/** Engineering floor/ceiling for sign-in limits in deployed environments (OQ-004 sets the final policy). */
export const MIN_PRODUCTION_OTP_COOLDOWN_SECONDS = 30;
export const MAX_PRODUCTION_OTP_REQUESTS_PER_HOUR = 10;
export const MAX_PRODUCTION_OTP_VERIFY_ATTEMPTS = 5;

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
    if (config.OTP_PROVIDER === 'development') {
      problems.push(
        'OTP_PROVIDER: the development OTP adapter is not allowed in staging/production (OQ-004)',
      );
    }
    for (const key of [
      'NOTIFICATIONS_SMS_PROVIDER',
      'NOTIFICATIONS_PUSH_PROVIDER',
      'NOTIFICATIONS_EMAIL_PROVIDER',
    ] as const) {
      if (config[key] === 'development') {
        problems.push(
          `${key}: the development adapter is not allowed in staging/production (OQ-004)`,
        );
      }
    }
    if (config.PAYMENT_PROVIDER === 'test') {
      problems.push(
        'PAYMENT_PROVIDER: the test payment provider is not allowed in staging/production',
      );
    }
    if (config.PAYOUT_PROVIDER === 'test') {
      problems.push(
        'PAYOUT_PROVIDER: the test bank payout provider is not allowed in staging/production',
      );
    }
    if (config.DEV_OTP_CODE !== undefined) {
      problems.push('DEV_OTP_CODE: must not be set in staging/production');
    }
    // Relaxed sign-in limits exist only so automated browser tests can sign in repeatedly on a
    // development machine. A deployed system must keep the brute-force and SMS-cost protections.
    if (config.OTP_RESEND_COOLDOWN_SECONDS < MIN_PRODUCTION_OTP_COOLDOWN_SECONDS) {
      problems.push(
        `OTP_RESEND_COOLDOWN_SECONDS: must be at least ${MIN_PRODUCTION_OTP_COOLDOWN_SECONDS} in staging/production`,
      );
    }
    if (config.OTP_MAX_REQUESTS_PER_HOUR > MAX_PRODUCTION_OTP_REQUESTS_PER_HOUR) {
      problems.push(
        `OTP_MAX_REQUESTS_PER_HOUR: must be at most ${MAX_PRODUCTION_OTP_REQUESTS_PER_HOUR} in staging/production`,
      );
    }
    if (config.OTP_MAX_VERIFY_ATTEMPTS > MAX_PRODUCTION_OTP_VERIFY_ATTEMPTS) {
      problems.push(
        `OTP_MAX_VERIFY_ATTEMPTS: must be at most ${MAX_PRODUCTION_OTP_VERIFY_ATTEMPTS} in staging/production`,
      );
    }
    for (const key of [
      'AUTH_ACCESS_TOKEN_SECRET',
      'OTP_HASH_SECRET',
      'STORAGE_SECRET_ACCESS_KEY',
    ] as const) {
      if (looksLikePlaceholder(config[key])) {
        problems.push(`${key}: must be a real secret in staging/production`);
      }
    }
    if (!config.STORAGE_SERVER_SIDE_ENCRYPTION) {
      problems.push(
        'STORAGE_SERVER_SIDE_ENCRYPTION: must be true in staging/production (encryption at rest)',
      );
    }
    if (config.STORAGE_CREATE_BUCKET) {
      problems.push('STORAGE_CREATE_BUCKET: must be false in staging/production');
    }
    if (!config.MFA_ENFORCED) {
      problems.push('MFA_ENFORCED: must be true in staging/production (OQ-007)');
    }
    if (!config.MAKER_CHECKER_ENABLED) {
      problems.push('MAKER_CHECKER_ENABLED: must be true in staging/production (D-14)');
    }
    if (config.STORAGE_ENDPOINT?.startsWith('http://')) {
      problems.push('STORAGE_ENDPOINT: must use https in staging/production');
    }
  }

  // In staging/production the development provider itself is already rejected above.
  if (config.OTP_PROVIDER === 'development' && !DEPLOYED_ENVIRONMENTS.includes(config.NODE_ENV)) {
    if (config.DEV_OTP_CODE === undefined) {
      problems.push('DEV_OTP_CODE: required when OTP_PROVIDER=development');
    } else if (config.DEV_OTP_CODE.length !== config.OTP_LENGTH) {
      problems.push('DEV_OTP_CODE: length must equal OTP_LENGTH');
    }
  }

  if (config.MFA_ENFORCED && !config.MFA_ENCRYPTION_KEY) {
    problems.push('MFA_ENCRYPTION_KEY: required when MFA_ENFORCED=true');
  }

  if (config.PAYMENT_PROVIDER === 'test' && !config.PAYMENT_TEST_WEBHOOK_SECRET) {
    problems.push('PAYMENT_TEST_WEBHOOK_SECRET: required when PAYMENT_PROVIDER=test');
  }

  if (
    config.AUTH_ACCESS_TOKEN_SECRET !== undefined &&
    config.AUTH_ACCESS_TOKEN_SECRET === config.OTP_HASH_SECRET
  ) {
    problems.push('OTP_HASH_SECRET: must differ from AUTH_ACCESS_TOKEN_SECRET');
  }

  if (problems.length > 0) {
    throw new Error(`Invalid environment configuration:\n  - ${problems.join('\n  - ')}`);
  }

  return config;
}
