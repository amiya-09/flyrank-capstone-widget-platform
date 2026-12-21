import { createApp } from './app';
import { loadEnv, parseTrustProxy } from './config/env';
import { createConsoleEmailSender, createFailingEmailSender } from './email/emailSender';
import { createGeoChain } from './geo/geoChain';
import { createIpApiComProvider, createIpapiCoProvider, switchOffProviders } from './geo/providers';
import { createJobWorker } from './jobs/worker';
import { prisma } from './lib/prisma';
import { createDashboardRepository } from './repositories/dashboard.repository';
import { createJobRepository } from './repositories/job.repository';
import { createUserRepository } from './repositories/user.repository';
import { createPublicWidgetRepository } from './repositories/publicWidget.repository';
import { createSubmissionRepository } from './repositories/submission.repository';
import { createWidgetRepository } from './repositories/widget.repository';
import { createAuthService } from './services/auth.service';
import { createDashboardService } from './services/dashboard.service';
import { CONFIRMATION_EMAIL, createConfirmationEmailHandler } from './services/notification.service';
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
  dashboard: createDashboardService({ dashboard: createDashboardRepository(prisma) }),
  submissions: createSubmissionService({
    submissions: createSubmissionRepository(prisma),
    // Provider A, then provider B, then save without a location.
    geo: createGeoChain({
      providers: switchOffProviders([createIpApiComProvider(), createIpapiCoProvider()], env.GEO_PROVIDERS_DOWN),
      timeoutMs: env.GEO_TIMEOUT_MS,
      cooldownMs: env.GEO_COOLDOWN_MS,
      demoPublicIp: env.GEO_DEMO_PUBLIC_IP,
    }),
  }),
  rateLimits: {
    perIpPerMinute: env.RATE_LIMIT_PER_IP_PER_MINUTE,
    perWidgetPerMinute: env.RATE_LIMIT_PER_WIDGET_PER_MINUTE,
  },
  trustProxy: parseTrustProxy(env.TRUST_PROXY),
});

// Background worker: sends confirmation emails from the job table, with retries.
// It runs inside the API process; a failed email never affects the submission.
const worker = createJobWorker({
  jobs: createJobRepository(prisma),
  handlers: {
    [CONFIRMATION_EMAIL]: createConfirmationEmailHandler({
      prisma,
      email: env.EMAIL_MODE === 'fail' ? createFailingEmailSender() : createConsoleEmailSender(),
    }),
  },
});
worker.start(env.JOB_POLL_INTERVAL_MS);

const server = app.listen(env.PORT, () => {
  console.log(`API listening on http://localhost:${env.PORT}`);
  // Demo switches are loud on purpose, so nobody forgets one is on.
  if (env.GEO_PROVIDERS_DOWN.length > 0) {
    console.warn(`demo: geo provider(s) switched off by GEO_PROVIDERS_DOWN: ${env.GEO_PROVIDERS_DOWN.join(', ')}`);
  }
  if (env.GEO_DEMO_PUBLIC_IP) console.warn('demo: local visitor IPs are geo-located as GEO_DEMO_PUBLIC_IP');
  if (env.EMAIL_MODE === 'fail') console.warn('demo: EMAIL_MODE=fail, every confirmation email will fail');
});

// Finish in-flight requests and close the DB pool when Docker or Ctrl+C stops us.
function shutdown(signal: string): void {
  console.log(`${signal} received, shutting down`);
  server.close(() => {
    // Let an email being sent right now finish before closing the database pool.
    void worker
      .stop()
      .then(() => prisma.$disconnect())
      .finally(() => process.exit(0));
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
