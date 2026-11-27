import { NodeEnvironment, validateEnvironment } from './env.validation';

const validDevelopmentEnv = (): Record<string, string> => ({
  NODE_ENV: 'development',
  DATABASE_HOST: 'localhost',
  DATABASE_NAME: 'bellnova',
  DATABASE_USER: 'bellnova',
  DATABASE_PASSWORD: 'bellnova_local_dev_change_me',
  REDIS_HOST: 'localhost',
});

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
});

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
    it('accepts a correctly hardened production configuration', () => {
      expect(() => validateEnvironment(validProductionEnv())).not.toThrow();
    });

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
