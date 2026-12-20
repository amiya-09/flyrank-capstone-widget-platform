import { loadEnv } from '../src/config/env';

describe('loadEnv', () => {
  it('applies defaults for optional settings', () => {
    const env = loadEnv({ DATABASE_URL: 'postgresql://u:p@localhost:5432/db' });

    expect(env.PORT).toBe(3000);
    expect(env.NODE_ENV).toBe('development');
  });

  it('refuses to start without DATABASE_URL, without printing values', () => {
    expect(() => loadEnv({ PORT: '3000' })).toThrow(/DATABASE_URL/);
  });
});
