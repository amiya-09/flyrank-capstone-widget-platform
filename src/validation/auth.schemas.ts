import { z } from 'zod';

// Emails are trimmed and lowercased, so "Amiya@X.com " and "amiya@x.com" are the same account.
const email = z.string().trim().toLowerCase().max(254).pipe(z.email('Must be a valid email address'));

// bcrypt only looks at the first 72 bytes of a password and silently ignores the rest,
// so longer passwords are refused instead of being quietly cut short.
const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes');

export const registerSchema = z.object({
  email,
  password,
  companyName: z.string().trim().min(1, 'Company name is required').max(100),
});

export const loginSchema = z.object({
  email,
  // No length rules on login: a wrong password is just a wrong password (401), not a 400.
  password: z.string().min(1, 'Password is required'),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
