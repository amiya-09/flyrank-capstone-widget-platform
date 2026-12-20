import { createApp } from './app';
import { loadEnv } from './config/env';
import { prisma } from './lib/prisma';
import { createUserRepository } from './repositories/user.repository';
import { createAuthService } from './services/auth.service';

const env = loadEnv();

const auth = createAuthService({
  users: createUserRepository(prisma),
  jwtSecret: env.JWT_SECRET,
  jwtExpiresInSeconds: env.JWT_EXPIRES_IN_SECONDS,
  bcryptRounds: env.BCRYPT_ROUNDS,
});

const app = createApp({
  checkDatabase: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  auth,
});

const server = app.listen(env.PORT, () => {
  console.log(`API listening on http://localhost:${env.PORT}`);
});

// Finish in-flight requests and close the DB pool when Docker or Ctrl+C stops us.
function shutdown(signal: string): void {
  console.log(`${signal} received, shutting down`);
  server.close(() => {
    void prisma.$disconnect().finally(() => process.exit(0));
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
