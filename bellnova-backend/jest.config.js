/** Unit test configuration. Unit tests live next to the code as *.spec.ts. */
/** @type {import('jest').Config} */
module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: 'src',
  testRegex: '.*\.spec\.ts$',
  transform: { '^.+\.ts$': ['ts-jest', { tsconfig: '<rootDir>/../tsconfig.json' }] },
  collectCoverageFrom: ['**/*.ts', '!**/*.spec.ts', '!main.ts', '!database/migrations/**'],
  coverageDirectory: '../coverage',
  testEnvironment: 'node',
};
