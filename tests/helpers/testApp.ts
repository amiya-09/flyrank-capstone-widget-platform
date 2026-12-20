import type { Express } from 'express';
import { createApp } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { createUserRepository } from '../../src/repositories/user.repository';
import { createWidgetRepository } from '../../src/repositories/widget.repository';
import { createAuthService, type AuthService } from '../../src/services/auth.service';
import { createWidgetService } from '../../src/services/widget.service';

export const TEST_PUBLIC_BASE_URL = 'http://api.widgets.test';

export const TEST_JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

// The real app wired to the test database. bcrypt uses 4 rounds so tests stay fast;
// production uses 12 (BCRYPT_ROUNDS).
export function buildTestApp(): { app: Express; auth: AuthService } {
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
  });
  return { app, auth };
}
