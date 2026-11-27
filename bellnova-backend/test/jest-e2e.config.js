/**
 * End-to-end test configuration.
 * Requires the local Docker services (PostgreSQL/PostGIS + Redis) to be running.
 * See docs/development/SETUP.md.
 */
/** @type {import('jest').Config} */
module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '.',
  testRegex: '.*\.e2e-spec\.ts$',
  transform: { '^.+\.ts$': ['ts-jest', { tsconfig: '<rootDir>/../tsconfig.json' }] },
  setupFiles: ['<rootDir>/setup-e2e-env.ts'],
  testEnvironment: 'node',
  testTimeout: 30000,
};
