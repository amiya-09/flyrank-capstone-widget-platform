import type { PublicWidgetRepository } from '../../src/repositories/publicWidget.repository';
import type { AuthService } from '../../src/services/auth.service';
import type { DashboardService } from '../../src/services/dashboard.service';
import type { SubmissionService } from '../../src/services/submission.service';
import type { WidgetService } from '../../src/services/widget.service';

// For unit tests that never reach an auth route: any call means the test is wrong.
export const unusedAuth: AuthService = {
  register: () => Promise.reject(new Error('auth not expected in this test')),
  login: () => Promise.reject(new Error('auth not expected in this test')),
  verifyToken: () => {
    throw new Error('auth not expected in this test');
  },
  getOwner: () => Promise.reject(new Error('auth not expected in this test')),
};

const notExpected = () => Promise.reject(new Error('widgets not expected in this test'));

export const unusedWidgets: WidgetService = {
  create: notExpected,
  list: notExpected,
  get: notExpected,
  update: notExpected,
  remove: notExpected,
  embed: notExpected,
};

export const unusedPublicWidgets: PublicWidgetRepository = {
  findActiveById: () => Promise.reject(new Error('public widgets not expected in this test')),
};

export const unusedSubmissions: SubmissionService = {
  submit: () => Promise.reject(new Error('submissions not expected in this test')),
};

export const unusedDashboard: DashboardService = {
  listSubmissions: () => Promise.reject(new Error('dashboard not expected in this test')),
  stats: () => Promise.reject(new Error('dashboard not expected in this test')),
};
