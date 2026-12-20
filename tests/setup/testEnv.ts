import { config as loadDotenv } from 'dotenv';

// Works out which database the integration tests may use, and refuses anything risky.
// The tests wipe every table, so pointing them at a real database would destroy its data.
export function resolveTestDatabaseUrl(): string {
  loadDotenv({ quiet: true });
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      'TEST_DATABASE_URL is not set. Add it to .env (see .env.example), e.g. ' +
        'postgresql://widget:<password>@localhost:5432/widget_platform_test',
    );
  }
  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to run tests against "${dbName}": the test database name must end in "_test".`);
  }
  if (process.env.DATABASE_URL && process.env.DATABASE_URL === url) {
    throw new Error('TEST_DATABASE_URL must not be the same as DATABASE_URL.');
  }
  return url;
}
