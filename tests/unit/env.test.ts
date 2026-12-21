import { loadEnv, parseTrustProxy } from '../../src/config/env';

const valid = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  JWT_SECRET: 'x'.repeat(32),
};

describe('loadEnv', () => {
  it('applies defaults for optional settings', () => {
    const env = loadEnv(valid);

    expect(env.PORT).toBe(3000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.JWT_EXPIRES_IN_SECONDS).toBe(3600);
    expect(env.BCRYPT_ROUNDS).toBe(12);
  });

  it('refuses to start without DATABASE_URL, without printing values', () => {
    expect(() => loadEnv({ JWT_SECRET: valid.JWT_SECRET })).toThrow(/DATABASE_URL/);
  });

  it('refuses a JWT_SECRET shorter than 32 characters, without printing it', () => {
    const shortSecret = 'too-short-secret';
    let message = '';
    try {
      loadEnv({ ...valid, JWT_SECRET: shortSecret });
    } catch (err) {
      message = (err as Error).message;
    }

    expect(message).toMatch(/JWT_SECRET must be at least 32 characters/);
    expect(message).not.toContain(shortSecret);
  });
});

describe('parseTrustProxy', () => {
  it.each([
    ['false', false],
    ['true', true],
    ['1', 1],
    ['2', 2],
    ['loopback', 'loopback'],
  ])('turns TRUST_PROXY=%s into %p for Express', (input, expected) => {
    expect(parseTrustProxy(input)).toBe(expected);
  });

  it('defaults to not trusting any proxy', () => {
    expect(loadEnv(valid).TRUST_PROXY).toBe('false');
  });
});

describe('rate limit settings', () => {
  it('default to 10 per IP and 100 per widget per minute', () => {
    const env = loadEnv(valid);
    expect(env.RATE_LIMIT_PER_IP_PER_MINUTE).toBe(10);
    expect(env.RATE_LIMIT_PER_WIDGET_PER_MINUTE).toBe(100);
  });

  it('refuse zero or non-numbers, so the limit can never be switched off by a typo', () => {
    expect(() => loadEnv({ ...valid, RATE_LIMIT_PER_IP_PER_MINUTE: '0' })).toThrow(/RATE_LIMIT_PER_IP_PER_MINUTE/);
    expect(() => loadEnv({ ...valid, RATE_LIMIT_PER_WIDGET_PER_MINUTE: 'lots' })).toThrow(/RATE_LIMIT_PER_WIDGET_PER_MINUTE/);
  });
});

describe('geo settings', () => {
  it('default to 1.5 s per provider and a 30 s cool-down', () => {
    const env = loadEnv(valid);
    expect(env.GEO_TIMEOUT_MS).toBe(1500);
    expect(env.GEO_COOLDOWN_MS).toBe(30_000);
  });

  it('refuse a timeout so long it would hang every submission', () => {
    expect(() => loadEnv({ ...valid, GEO_TIMEOUT_MS: '60000' })).toThrow(/GEO_TIMEOUT_MS/);
  });

  it('have no demo switches on by default', () => {
    const env = loadEnv(valid);
    expect(env.GEO_DEMO_PUBLIC_IP).toBeUndefined();
    expect(env.GEO_PROVIDERS_DOWN).toEqual([]);
  });

  it('read GEO_PROVIDERS_DOWN as a list of known provider names', () => {
    expect(loadEnv({ ...valid, GEO_PROVIDERS_DOWN: 'ip-api.com' }).GEO_PROVIDERS_DOWN).toEqual(['ip-api.com']);
    expect(loadEnv({ ...valid, GEO_PROVIDERS_DOWN: ' ip-api.com , ipapi.co ' }).GEO_PROVIDERS_DOWN).toEqual([
      'ip-api.com',
      'ipapi.co',
    ]);
  });

  it('refuse a provider name with a typo, so a demo switch can never silently do nothing', () => {
    expect(() => loadEnv({ ...valid, GEO_PROVIDERS_DOWN: 'ip-api' })).toThrow(/GEO_PROVIDERS_DOWN/);
  });

  it('refuse a local address as GEO_DEMO_PUBLIC_IP', () => {
    expect(loadEnv({ ...valid, GEO_DEMO_PUBLIC_IP: '81.2.69.142' }).GEO_DEMO_PUBLIC_IP).toBe('81.2.69.142');
    expect(() => loadEnv({ ...valid, GEO_DEMO_PUBLIC_IP: '192.168.1.5' })).toThrow(/GEO_DEMO_PUBLIC_IP/);
    expect(() => loadEnv({ ...valid, GEO_DEMO_PUBLIC_IP: 'not-an-ip' })).toThrow(/GEO_DEMO_PUBLIC_IP/);
  });
});

describe('email settings', () => {
  it('default to the console sender and a 2 s poll', () => {
    const env = loadEnv(valid);
    expect(env.EMAIL_MODE).toBe('console');
    expect(env.JOB_POLL_INTERVAL_MS).toBe(2000);
  });

  it('refuse an unknown EMAIL_MODE', () => {
    expect(() => loadEnv({ ...valid, EMAIL_MODE: 'smtp' })).toThrow(/EMAIL_MODE/);
  });
});
