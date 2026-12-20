import { z } from 'zod';

export const WIDGET_TYPES = ['signup_form', 'cta', 'popover'] as const;
export const FIELD_KINDS = ['email', 'text', 'textarea', 'tel'] as const;
export const POSITIONS = ['inline', 'bottom-right', 'bottom-left', 'center'] as const;

// One form field the widget will render, e.g. { name: "email", label: "Your email", kind: "email" }.
// Names must start with a letter, so names starting with "_" stay free for internal fields
// like the honeypot (piece 4).
export const fieldSchema = z
  .object({
    name: z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/, 'Use letters, numbers and _ (start with a letter, max 40)'),
    label: z.string().trim().min(1, 'Label is required').max(100),
    kind: z.enum(FIELD_KINDS),
    required: z.boolean().default(false),
    // Keeps every submission well under the 10 KB body limit (10 fields x 1000 characters max).
    maxLength: z.number().int().min(1).max(1000).default(255),
  })
  .strict();

const fieldsSchema = z
  .array(fieldSchema)
  .min(1, 'A widget needs at least one field')
  .max(10, 'A widget can have at most 10 fields')
  .refine(
    (fields) => new Set(fields.map((f) => f.name.toLowerCase())).size === fields.length,
    'Field names must be unique',
  );

const displayOptionsShape = {
  position: z.enum(POSITIONS),
  primaryColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Use a hex colour like #2563eb'),
  successMessage: z.string().trim().min(1).max(200),
};

export const DEFAULT_DISPLAY_OPTIONS = {
  position: 'bottom-right',
  primaryColor: '#2563eb',
  successMessage: "Thanks! You're on the list.",
} as const;

const displayOptionsWithDefaults = z
  .object({
    position: displayOptionsShape.position.default(DEFAULT_DISPLAY_OPTIONS.position),
    primaryColor: displayOptionsShape.primaryColor.default(DEFAULT_DISPLAY_OPTIONS.primaryColor),
    successMessage: displayOptionsShape.successMessage.default(DEFAULT_DISPLAY_OPTIONS.successMessage),
  })
  .strict()
  .prefault({});

// An origin is scheme + host (+ port), e.g. "https://sweetcrumbs.com". It's what browsers send
// in the Origin header. Input is normalised: "https://SweetCrumbs.com/" becomes "https://sweetcrumbs.com".
const origin = z
  .string()
  .trim()
  .transform((value, ctx) => {
    try {
      const url = new URL(value);
      const isWebsite = url.protocol === 'http:' || url.protocol === 'https:';
      const isBareOrigin = url.pathname === '/' && !url.search && !url.hash && !url.username;
      if (isWebsite && isBareOrigin) return url.origin;
    } catch {
      // fall through to the error below
    }
    ctx.addIssue({ code: 'custom', message: 'Use a website origin like https://sweetcrumbs.com (no path)' });
    return z.NEVER;
  });

const allowedOrigins = z
  .array(origin)
  .max(20, 'At most 20 allowed origins')
  .transform((list) => [...new Set(list)]);

const title = z.string().trim().min(1, 'Title is required').max(120);
const description = z.string().trim().max(500).nullable();
const buttonText = z.string().trim().min(1, 'Button text is required').max(40);

// .strict() everywhere: unknown fields like "ownerId" are refused with a 400 instead of
// being silently ignored, so an attempt to set someone else as owner is visible.
export const createWidgetSchema = z
  .object({
    type: z.enum(WIDGET_TYPES),
    title,
    description: description.optional(),
    buttonText,
    fields: fieldsSchema,
    displayOptions: displayOptionsWithDefaults,
    isActive: z.boolean().default(true),
    // Empty (the default) means any website may send submissions.
    allowedOrigins: allowedOrigins.default([]),
  })
  .strict();

// PATCH: send only what changes. displayOptions can also be partial; it is merged with the current one.
export const updateWidgetSchema = z
  .object({
    type: z.enum(WIDGET_TYPES).optional(),
    title: title.optional(),
    description: description.optional(),
    buttonText: buttonText.optional(),
    fields: fieldsSchema.optional(),
    displayOptions: z
      .object({
        position: displayOptionsShape.position.optional(),
        primaryColor: displayOptionsShape.primaryColor.optional(),
        successMessage: displayOptionsShape.successMessage.optional(),
      })
      .strict()
      .optional(),
    isActive: z.boolean().optional(),
    allowedOrigins: allowedOrigins.optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'Send at least one field to change');

export type WidgetField = z.infer<typeof fieldSchema>;
export type DisplayOptions = z.infer<typeof displayOptionsWithDefaults>;
export type CreateWidgetInput = z.infer<typeof createWidgetSchema>;
export type UpdateWidgetInput = z.infer<typeof updateWidgetSchema>;
