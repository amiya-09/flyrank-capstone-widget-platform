import { createApp } from './app';
import { loadEnv, parseTrustProxy } from './config/env';
import { createGeoChain } from './geo/geoChain';
import { createIpApiComProvider, createIpapiCoProvider } from './geo/providers';
import { prisma } from './lib/prisma';
import { createUserRepository } from './repositories/user.repository';
import { createPublicWidgetRepository } from './repositories/publicWidget.repository';
import { createSubmissionRepository } from './repositories/submission.repository';
import { createWidgetRepository } from './repositories/widget.repository';
import { createAuthService } from './services/auth.service';
import { createSubmissionService } from './services/submission.service';
import { createWidgetService } from './services/widget.service';

const env = loadEnv();

const auth = createAuthService({
  users: createUserRepository(prisma),
  jwtSecret: env.JWT_SECRET,
  jwtExpiresInSeconds: env.JWT_EXPIRES_IN_SECONDS,
  bcryptRounds: env.BCRYPT_ROUNDS,
});

const widgets = createWidgetService({
  widgets: createWidgetRepository(prisma),
  publicBaseUrl: env.PUBLIC_BASE_URL,
});

const app = createApp({
  checkDatabase: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  auth,
  widgets,
  publicWidgets: createPublicWidgetRepository(prisma),
  submissions: createSubmissionService({
    submissions: createSubmissionRepository(prisma),
    // Provider A, then provider B, then save without a location.
    geo: createGeoChain({
      providers: [createIpApiComProvider(), createIpapiCoProvider()],
      timeoutMs: env.GEO_TIMEOUT_MS,
      cooldownMs: env.GEO_COOLDOWN_MS,
    }),
  }),
  rateLimits: {
    perIpPerMinute: env.RATE_LIMIT_PER_IP_PER_MINUTE,
    perWidgetPerMinute: env.RATE_LIMIT_PER_WIDGET_PER_MINUTE,
  },
  trustProxy: parseTrustProxy(env.TRUST_PROXY),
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
