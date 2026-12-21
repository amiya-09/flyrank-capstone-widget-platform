import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';
import { isLocatableIp } from '../geo/privateIp';
import { GEO_PROVIDER_NAMES } from '../geo/providers';

// Reads settings from the environment (and .env in development) once, at startup.
// If something required is missing, the app refuses to start instead of failing later.
loadDotenv({ quiet: true });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  // Where this API is reachable from the internet. Used to build the embed snippet.
  PUBLIC_BASE_URL: z.url().default('http://localhost:3000'),
  // Whether to believe the X-Forwarded-For header when working out a visitor's IP.
  // Keep "false" unless the API really sits behind a proxy you control: otherwise anyone can fake
  // the header to pretend to be a different IP and slip past rate limits.
  // Accepts false, true, a number of proxy hops (e.g. 1), or Express values like "loopback".
  TRUST_PROXY: z.string().default('false'),
  // Public submission limits, per minute. Over the limit the visitor gets 429 with Retry-After.
  RATE_LIMIT_PER_IP_PER_MINUTE: z.coerce.number().int().positive().default(10),
  RATE_LIMIT_PER_WIDGET_PER_MINUTE: z.coerce.number().int().positive().default(100),
  // Geo lookup: how long each provider gets (ms), and how long to skip a provider after it fails.
  GEO_TIMEOUT_MS: z.coerce.number().int().min(100).max(10_000).default(1500),
  GEO_COOLDOWN_MS: z.coerce.number().int().min(0).default(30_000),
  // Local demos only: a public IP to look up when the visitor's IP is local (empty = off).
  GEO_DEMO_PUBLIC_IP: z
    .string()
    .trim()
    .default('')
    .refine((value) => value === '' || isLocatableIp(value), 'Must be a public IP address, or empty')
    .transform((value) => value || undefined),
  // Demos and probes: providers to treat as down, comma-separated (e.g. "ip-api.com"). Empty = none.
  GEO_PROVIDERS_DOWN: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(GEO_PROVIDER_NAMES))),
  // Confirmation email: "console" writes it to the log ($0). "fail" makes every send fail (for demos).
  EMAIL_MODE: z.enum(['console', 'fail']).default('console'),
  // How often the background worker checks for due jobs.
  JOB_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(2000),
  // Signs owner login tokens. Anyone who knows it can forge a login, so it must be long and secret.
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  // How long a login token stays valid, in seconds (default 1 hour).
  JWT_EXPIRES_IN_SECONDS: z.coerce.number().int().positive().default(3600),
  // bcrypt work factor: each +1 doubles the time to hash (and to brute-force) a password.
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    // Only variable names and problems are printed, never values.
    const problems = parsed.error.issues
      .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return parsed.data;
}

// Turns TRUST_PROXY into the value Express's "trust proxy" setting expects.
export function parseTrustProxy(value: string): boolean | number | string {
  if (value === 'false') return false;
  if (value === 'true') return true;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}
