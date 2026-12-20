import type { AuthService } from '../../src/services/auth.service';

// For unit tests that never reach an auth route: any call means the test is wrong.
export const unusedAuth: AuthService = {
  register: () => Promise.reject(new Error('auth not expected in this test')),
  login: () => Promise.reject(new Error('auth not expected in this test')),
  verifyToken: () => {
    throw new Error('auth not expected in this test');
  },
  getOwner: () => Promise.reject(new Error('auth not expected in this test')),
};
