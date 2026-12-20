/** @type {import('jest').Config} */
const shared = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  clearMocks: true,
};

module.exports = {
  // Integration tests share one test database, so test files run one at a time.
  maxWorkers: 1,
  projects: [
    {
      ...shared,
      displayName: 'unit',
      roots: ['<rootDir>/tests/unit'],
    },
    {
      ...shared,
      displayName: 'integration',
      roots: ['<rootDir>/tests/integration'],
      globalSetup: '<rootDir>/tests/setup/globalSetup.ts',
      setupFiles: ['<rootDir>/tests/setup/useTestDatabase.ts'],
    },
  ],
};
