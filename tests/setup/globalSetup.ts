import { execSync } from 'node:child_process';
import { resolveTestDatabaseUrl } from './testEnv';

// Runs once before the integration tests: brings the test database up to the latest migration.
// (prisma migrate deploy also creates the database if it doesn't exist yet.)
export default function globalSetup(): void {
  const url = resolveTestDatabaseUrl();
  try {
    execSync('npx prisma migrate deploy', {
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    });
  } catch (err) {
    const output = (err as { stdout?: Buffer; stderr?: Buffer });
    throw new Error(
      'Could not prepare the test database. Is Postgres running? Try: docker compose up -d db\n' +
        `${output.stdout?.toString() ?? ''}${output.stderr?.toString() ?? ''}`,
    );
  }
}
