import type { Express } from 'express';
import { createApp } from '../../src/app';
import { createGeoChain } from '../../src/geo/geoChain';
import type { GeoLookup } from '../../src/geo/types';
import { prisma } from '../../src/lib/prisma';
import type { RateLimitSettings } from '../../src/middleware/rateLimits';
import { createDashboardRepository } from '../../src/repositories/dashboard.repository';
import { createPublicWidgetRepository } from '../../src/repositories/publicWidget.repository';
import { createSubmissionRepository } from '../../src/repositories/submission.repository';
import { createUserRepository } from '../../src/repositories/user.repository';
import { createWidgetRepository } from '../../src/repositories/widget.repository';
import { createAuthService, type AuthService } from '../../src/services/auth.service';
import { createDashboardService } from '../../src/services/dashboard.service';
import { createSubmissionService } from '../../src/services/submission.service';
import { createWidgetService } from '../../src/services/widget.service';

export const TEST_PUBLIC_BASE_URL = 'http://api.widgets.test';

export const TEST_JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

// The real app wired to the test database. bcrypt uses 4 rounds so tests stay fast;
// production uses 12 (BCRYPT_ROUNDS).
// Rate limits are high by default so ordinary tests never hit them; the rate-limit tests pass low ones.
export function buildTestApp(
  options: {
    trustProxy?: boolean | number | string;
    rateLimits?: RateLimitSettings;
    geo?: GeoLookup;
    // A fixed clock for the dashboard stats tests.
    now?: () => Date;
  } = {},
): {
  app: Express;
  auth: AuthService;
} {
  const auth = createAuthService({
    users: createUserRepository(prisma),
    jwtSecret: TEST_JWT_SECRET,
    jwtExpiresInSeconds: 3600,
    bcryptRounds: 4,
  });
  const widgets = createWidgetService({
    widgets: createWidgetRepository(prisma),
    publicBaseUrl: TEST_PUBLIC_BASE_URL,
  });
  const app = createApp({
    checkDatabase: async () => {
      await prisma.$queryRaw`SELECT 1`;
    },
    auth,
    widgets,
    publicWidgets: createPublicWidgetRepository(prisma),
    dashboard: createDashboardService({ dashboard: createDashboardRepository(prisma), now: options.now }),
    // No geo providers by default (no network in tests); the geo tests pass fake ones.
    submissions: createSubmissionService({
      submissions: createSubmissionRepository(prisma),
      geo: options.geo ?? createGeoChain({ providers: [], timeoutMs: 1000, cooldownMs: 0 }),
    }),
    rateLimits: options.rateLimits ?? { perIpPerMinute: 1000, perWidgetPerMinute: 1000 },
    trustProxy: options.trustProxy ?? false,
  });
  return { app, auth };
}
