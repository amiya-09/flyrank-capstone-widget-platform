import { resolveTestDatabaseUrl } from './testEnv';

// Runs in each integration test file before any app code is imported, so the shared
// Prisma client connects to the test database and never to the dev one.
process.env.DATABASE_URL = resolveTestDatabaseUrl();
process.env.NODE_ENV = 'test';
