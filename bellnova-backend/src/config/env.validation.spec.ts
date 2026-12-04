import { NodeEnvironment, validateEnvironment } from './env.validation';

const validDevelopmentEnv = (): Record<string, string> => ({
  NODE_ENV: 'development',
  DATABASE_HOST: 'localhost',
  DATABASE_NAME: 'bellnova',
  DATABASE_USER: 'bellnova',
  DATABASE_PASSWORD: 'bellnova_local_dev_change_me',
  REDIS_HOST: 'localhost',
  AUTH_ACCESS_TOKEN_SECRET: 'local_dev_access_token_secret_change_me_0123456789',
  OTP_PROVIDER: 'development',
  OTP_HASH_SECRET: 'local_dev_otp_hash_secret_change_me_9876543210ab',
  DEV_OTP_CODE: '246810',
  STORAGE_ENDPOINT: 'http://localhost:58333',
  STORAGE_BUCKET: 'bellnova-documents',
  STORAGE_ACCESS_KEY_ID: 'bellnova_local_storage_key',
  STORAGE_SECRET_ACCESS_KEY: 'bellnova_local_storage_secret_change_me',
});

/**
 * A hardened production configuration. It still uses the development OTP
 * provider because no production SMS adapter exists yet (OQ-004), so it is
 * expected to fail on OTP_PROVIDER, and only on OTP_PROVIDER.
 */
const validProductionEnv = (): Record<string, string> => ({
  NODE_ENV: 'production',
  LOG_FORMAT: 'json',
  DATABASE_HOST: 'db.internal',
  DATABASE_NAME: 'bellnova',
  DATABASE_USER: 'bellnova_app',
  DATABASE_PASSWORD: 'Xk29-pQ7v!Lm4zR8sT1w',
  DATABASE_SSL: 'true',
  REDIS_HOST: 'cache.internal',
  REDIS_PASSWORD: 'Hy83-Jd02!vNq7Lp',
  AUTH_ACCESS_TOKEN_SECRET: 'q8Zr2LwX9vNc4TbY7kHf3MdJ6pGs1QaE',
  OTP_PROVIDER: 'development',
  OTP_HASH_SECRET: 'Vn5Tg8Kx2Lw7Rb4Yc9Hd3Mj6Pq1Sz0Ae',
  STORAGE_BUCKET: 'bellnova-prod-documents',
  STORAGE_ACCESS_KEY_ID: 'AKIAEXAMPLEPRODKEY',
  STORAGE_SECRET_ACCESS_KEY: 'Qw7Er4Ty1Ui8Op5As2Df9Gh6Jk3Lz0Xc',
  STORAGE_SERVER_SIDE_ENCRYPTION: 'true',
  MFA_ENFORCED: 'true',
  MFA_ENCRYPTION_KEY: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=',
  MAKER_CHECKER_ENABLED: 'true',
});

const problemsOf = (env: Record<string, string>): string[] => {
  try {
    validateEnvironment(env);
    return [];
  } catch (error) {
    return (error as Error).message
      .split('\n')
      .slice(1)
      .map((line) => line.replace(/^\s*-\s*/, '').split(':')[0]);
  }
};

describe('validateEnvironment', () => {
  it('accepts a minimal development configuration and applies defaults', () => {
    const config = validateEnvironment(validDevelopmentEnv());

    expect(config.NODE_ENV).toBe(NodeEnvironment.Development);
    expect(config.PORT).toBe(3000);
    expect(config.DATABASE_PORT).toBe(5432);
    expect(config.REDIS_PORT).toBe(6379);
    expect(config.DATABASE_SSL).toBe(false);
    expect(config.DATABASE_MIGRATIONS_RUN).toBe(false);
    expect(config.LOG_FORMAT).toBe('pretty');
  });

  it('converts numeric and boolean strings to typed values', () => {
    const config = validateEnvironment({
      ...validDevelopmentEnv(),
      PORT: '8080',
      DATABASE_PORT: '55432',
      DATABASE_SSL: 'TRUE',
      SWAGGER_ENABLED: 'false',
    });

    expect(config.PORT).toBe(8080);
    expect(config.DATABASE_PORT).toBe(55432);
    expect(config.DATABASE_SSL).toBe(true);
    expect(config.SWAGGER_ENABLED).toBe(false);
  });

  it('treats an empty REDIS_PASSWORD as not set', () => {
    const config = validateEnvironment({ ...validDevelopmentEnv(), REDIS_PASSWORD: '' });
    expect(config.REDIS_PASSWORD).toBeUndefined();
  });

  it.each(['DATABASE_HOST', 'DATABASE_NAME', 'DATABASE_USER', 'DATABASE_PASSWORD', 'REDIS_HOST'])(
    'rejects configuration missing %s',
    (key) => {
      const env = validDevelopmentEnv();
      delete env[key];
      expect(() => validateEnvironment(env)).toThrow(key);
    },
  );

  it.each([
    ['PORT', '0'],
    ['PORT', 'abc'],
    ['DATABASE_PORT', '70000'],
    ['NODE_ENV', 'prod'],
    ['LOG_FORMAT', 'xml'],
    ['DATABASE_SSL', 'yes'],
  ])('rejects invalid %s=%s', (key, value) => {
    expect(() => validateEnvironment({ ...validDevelopmentEnv(), [key]: value })).toThrow(key);
  });

  it('never echoes secret values in validation errors', () => {
    // 11 characters: rejected in production for being shorter than 16.
    const env = { ...validProductionEnv(), DATABASE_PASSWORD: 'Tiny!Secret' };
    let message = '';
    try {
      validateEnvironment(env);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('DATABASE_PASSWORD');
    expect(message).not.toContain('Tiny!Secret');
  });

  describe('staging / production safeguards', () => {
    it('refuses production only because no real OTP provider exists yet (OQ-004)', () => {
      expect(problemsOf(validProductionEnv())).toEqual(['OTP_PROVIDER']);
    });

    it.each([
      ['OTP_RESEND_COOLDOWN_SECONDS', '0'],
      ['OTP_RESEND_COOLDOWN_SECONDS', '29'],
      ['OTP_MAX_REQUESTS_PER_HOUR', '50'],
      ['OTP_MAX_REQUESTS_PER_HOUR', '11'],
      ['OTP_MAX_VERIFY_ATTEMPTS', '10'],
      ['OTP_MAX_VERIFY_ATTEMPTS', '6'],
    ])('refuses relaxed sign-in limit %s=%s in production and staging', (key, value) => {
      for (const env of ['production', 'staging']) {
        expect(problemsOf({ ...validProductionEnv(), NODE_ENV: env, [key]: value })).toContain(key);
      }
    });

    it.each([
      'NOTIFICATIONS_SMS_PROVIDER',
      'NOTIFICATIONS_PUSH_PROVIDER',
      'NOTIFICATIONS_EMAIL_PROVIDER',
    ])('refuses the development adapter %s in production and staging (D-15)', (key) => {
      for (const env of ['production', 'staging']) {
        expect(
          problemsOf({ ...validProductionEnv(), NODE_ENV: env, [key]: 'development' }),
        ).toContain(key);
      }
    });

    it('accepts the strict sign-in limits in production', () => {
      expect(
        problemsOf({
          ...validProductionEnv(),
          OTP_RESEND_COOLDOWN_SECONDS: '30',
          OTP_MAX_REQUESTS_PER_HOUR: '10',
          OTP_MAX_VERIFY_ATTEMPTS: '5',
        }),
      ).toEqual(['OTP_PROVIDER']);
    });

    it('still allows relaxed sign-in limits in development and test', () => {
      for (const env of ['development', 'test']) {
        expect(
          problemsOf({
            ...validDevelopmentEnv(),
            NODE_ENV: env,
            OTP_RESEND_COOLDOWN_SECONDS: '0',
            OTP_MAX_REQUESTS_PER_HOUR: '50',
            OTP_MAX_VERIFY_ATTEMPTS: '10',
          }),
        ).toEqual([]);
      }
    });

    it('requires MFA and maker-checker in production', () => {
      const problems = problemsOf({
        ...validProductionEnv(),
        MFA_ENFORCED: 'false',
        MAKER_CHECKER_ENABLED: 'false',
      });
      expect(problems).toContain('MFA_ENFORCED');
      expect(problems).toContain('MAKER_CHECKER_ENABLED');
    });

    it('requires MFA_ENCRYPTION_KEY when MFA is enforced', () => {
      const env: Record<string, string> = { ...validProductionEnv() };
      delete env.MFA_ENCRYPTION_KEY;
      expect(problemsOf(env)).toContain('MFA_ENCRYPTION_KEY');
    });

    it('rejects DEV_OTP_CODE in production', () => {
      expect(problemsOf({ ...validProductionEnv(), DEV_OTP_CODE: '123456' })).toContain(
        'DEV_OTP_CODE',
      );
    });

    it.each(['AUTH_ACCESS_TOKEN_SECRET', 'OTP_HASH_SECRET'])(
      'rejects a placeholder %s in production',
      (key) => {
        expect(
          problemsOf({ ...validProductionEnv(), [key]: 'example_secret_change_me_0123456789ab' }),
        ).toContain(key);
      },
    );

    it.each(['staging', 'production'])('rejects the example database password in %s', (env) => {
      expect(() =>
        validateEnvironment({
          ...validProductionEnv(),
          NODE_ENV: env,
          DATABASE_PASSWORD: 'bellnova_local_dev_change_me',
        }),
      ).toThrow('DATABASE_PASSWORD');
    });

    it('rejects a short database password', () => {
      expect(() =>
        validateEnvironment({ ...validProductionEnv(), DATABASE_PASSWORD: 'Sh0rt!' }),
      ).toThrow('DATABASE_PASSWORD');
    });

    it('requires a Redis password', () => {
      const env = validProductionEnv();
      delete env.REDIS_PASSWORD;
      expect(() => validateEnvironment(env)).toThrow('REDIS_PASSWORD');
    });

    it('requires database TLS', () => {
      expect(() => validateEnvironment({ ...validProductionEnv(), DATABASE_SSL: 'false' })).toThrow(
        'DATABASE_SSL',
      );
    });

    it('requires JSON logs', () => {
      expect(() => validateEnvironment({ ...validProductionEnv(), LOG_FORMAT: 'pretty' })).toThrow(
        'LOG_FORMAT',
      );
    });

    it('does not apply production safeguards in development', () => {
      expect(() =>
        validateEnvironment({ ...validDevelopmentEnv(), DATABASE_SSL: 'false' }),
      ).not.toThrow();
    });
  });
});

describe('validateEnvironment: authentication settings', () => {
  const dev = (): Record<string, string> => ({
    NODE_ENV: 'development',
    DATABASE_HOST: 'localhost',
    DATABASE_NAME: 'bellnova',
    DATABASE_USER: 'bellnova',
    DATABASE_PASSWORD: 'bellnova_local_dev_change_me',
    REDIS_HOST: 'localhost',
    AUTH_ACCESS_TOKEN_SECRET: 'local_dev_access_token_secret_change_me_0123456789',
    OTP_PROVIDER: 'development',
    OTP_HASH_SECRET: 'local_dev_otp_hash_secret_change_me_9876543210ab',
    DEV_OTP_CODE: '246810',
    STORAGE_ENDPOINT: 'http://localhost:58333',
    STORAGE_BUCKET: 'bellnova-documents',
    STORAGE_ACCESS_KEY_ID: 'bellnova_local_storage_key',
    STORAGE_SECRET_ACCESS_KEY: 'bellnova_local_storage_secret_change_me',
  });

  it('applies OTP policy defaults', () => {
    const config = validateEnvironment(dev());
    expect(config).toMatchObject({
      OTP_LENGTH: 6,
      OTP_TTL_SECONDS: 300,
      OTP_MAX_VERIFY_ATTEMPTS: 5,
      AUTH_ACCESS_TOKEN_TTL_SECONDS: 900,
      AUTH_REFRESH_TOKEN_TTL_DAYS: 30,
    });
  });

  it('requires DEV_OTP_CODE for the development provider', () => {
    const env = dev();
    delete env.DEV_OTP_CODE;
    expect(() => validateEnvironment(env)).toThrow('DEV_OTP_CODE');
  });

  it('requires DEV_OTP_CODE to match OTP_LENGTH', () => {
    expect(() => validateEnvironment({ ...dev(), DEV_OTP_CODE: '1234' })).toThrow('DEV_OTP_CODE');
  });

  it('rejects short signing secrets', () => {
    expect(() => validateEnvironment({ ...dev(), AUTH_ACCESS_TOKEN_SECRET: 'too-short' })).toThrow(
      'AUTH_ACCESS_TOKEN_SECRET',
    );
  });

  it('rejects reusing the token secret as the OTP hash secret', () => {
    const env = dev();
    expect(() =>
      validateEnvironment({ ...env, OTP_HASH_SECRET: env.AUTH_ACCESS_TOKEN_SECRET }),
    ).toThrow('OTP_HASH_SECRET');
  });

  it('rejects unknown OTP providers', () => {
    expect(() => validateEnvironment({ ...dev(), OTP_PROVIDER: 'some-sms-vendor' })).toThrow(
      'OTP_PROVIDER',
    );
  });
});

describe('validateEnvironment: object storage settings', () => {
  const base = (): Record<string, string> => ({
    NODE_ENV: 'production',
    LOG_FORMAT: 'json',
    DATABASE_HOST: 'db.internal',
    DATABASE_NAME: 'bellnova',
    DATABASE_USER: 'bellnova_app',
    DATABASE_PASSWORD: 'Xk29-pQ7v!Lm4zR8sT1w',
    DATABASE_SSL: 'true',
    REDIS_HOST: 'cache.internal',
    REDIS_PASSWORD: 'Hy83-Jd02!vNq7Lp',
    AUTH_ACCESS_TOKEN_SECRET: 'q8Zr2LwX9vNc4TbY7kHf3MdJ6pGs1QaE',
    OTP_PROVIDER: 'development',
    OTP_HASH_SECRET: 'Vn5Tg8Kx2Lw7Rb4Yc9Hd3Mj6Pq1Sz0Ae',
    STORAGE_BUCKET: 'bellnova-prod-documents',
    STORAGE_ACCESS_KEY_ID: 'AKIAEXAMPLEPRODKEY',
    STORAGE_SECRET_ACCESS_KEY: 'Qw7Er4Ty1Ui8Op5As2Df9Gh6Jk3Lz0Xc',
    STORAGE_SERVER_SIDE_ENCRYPTION: 'true',
  });
  const problems = (env: Record<string, string>): string => {
    try {
      validateEnvironment(env);
      return '';
    } catch (error) {
      return (error as Error).message;
    }
  };

  it.each([
    [
      'encryption at rest disabled',
      { STORAGE_SERVER_SIDE_ENCRYPTION: 'false' },
      'STORAGE_SERVER_SIDE_ENCRYPTION',
    ],
    ['automatic bucket creation', { STORAGE_CREATE_BUCKET: 'true' }, 'STORAGE_CREATE_BUCKET'],
    [
      'a plain-http endpoint',
      { STORAGE_ENDPOINT: 'http://storage.internal:8333' },
      'STORAGE_ENDPOINT',
    ],
    [
      'a placeholder secret',
      { STORAGE_SECRET_ACCESS_KEY: 'storage_secret_change_me_123' },
      'STORAGE_SECRET_ACCESS_KEY',
    ],
  ])('rejects %s in production', (_label, change, key) => {
    expect(problems({ ...base(), ...change })).toContain(key);
  });

  it('accepts an https endpoint in production', () => {
    expect(
      problems({ ...base(), STORAGE_ENDPOINT: 'https://s3.ap-south-1.amazonaws.com' }),
    ).not.toContain('STORAGE_ENDPOINT');
  });

  it('rejects an invalid bucket name', () => {
    expect(problems({ ...base(), STORAGE_BUCKET: 'Bad_Bucket' })).toContain('STORAGE_BUCKET');
  });

  it('rejects an unknown compliance time zone', () => {
    expect(problems({ ...base(), COMPLIANCE_TIMEZONE: 'Mars/Olympus' })).toContain(
      'COMPLIANCE_TIMEZONE',
    );
  });
});
