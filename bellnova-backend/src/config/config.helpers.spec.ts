import { isSwaggerEnabled, parseCorsOrigins } from './config.helpers';
import { NodeEnvironment } from './env.validation';

describe('isSwaggerEnabled', () => {
  it.each([
    [NodeEnvironment.Development, true],
    [NodeEnvironment.Test, true],
    [NodeEnvironment.Staging, false],
    [NodeEnvironment.Production, false],
  ])('defaults for %s to %s', (env, expected) => {
    expect(isSwaggerEnabled({ NODE_ENV: env, SWAGGER_ENABLED: undefined })).toBe(expected);
  });

  it('honours an explicit setting', () => {
    expect(isSwaggerEnabled({ NODE_ENV: NodeEnvironment.Production, SWAGGER_ENABLED: true })).toBe(
      true,
    );
    expect(
      isSwaggerEnabled({ NODE_ENV: NodeEnvironment.Development, SWAGGER_ENABLED: false }),
    ).toBe(false);
  });
});

describe('parseCorsOrigins', () => {
  it('returns an empty list for missing values', () => {
    expect(parseCorsOrigins(undefined)).toEqual([]);
    expect(parseCorsOrigins('')).toEqual([]);
  });

  it('trims and drops empty entries', () => {
    expect(parseCorsOrigins(' http://a.test , ,http://b.test ')).toEqual([
      'http://a.test',
      'http://b.test',
    ]);
  });
});
