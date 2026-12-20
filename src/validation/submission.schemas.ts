import { z } from 'zod';
import type { WidgetField } from './widget.schemas';

// Optional fields: an empty string means "not filled in", same as leaving it out.
const emptyToUndefined = (value: unknown) => (value === '' ? undefined : value);

function ruleFor(field: WidgetField): z.ZodType {
  // A missing key arrives as undefined: for a required field that reads as "required",
  // anything else that is not a string is "Must be text".
  let rule = z
    .string({ error: (issue) => (issue.input === undefined ? 'This field is required' : 'Must be text') })
    .trim().max(field.maxLength, `At most ${field.maxLength} characters`);
  if (field.required) {
    rule = rule.min(1, 'This field is required');
  }

  let checked: z.ZodType = rule;
  if (field.kind === 'email') {
    checked = rule.pipe(z.email('Must be a valid email address'));
  } else if (field.kind === 'tel') {
    checked = rule.regex(/^[0-9+()\-.\s]{5,}$/, 'Must be a phone number');
  }

  if (field.required) {
    return checked;
  }
  return z.preprocess(emptyToUndefined, checked.optional());
}

// Builds the rules for one widget's form from its own field list, so every widget
// validates exactly the fields it asked for. Unknown fields are refused.
export function buildSubmissionSchema(fields: WidgetField[]) {
  const shape: Record<string, z.ZodType> = {};
  for (const field of fields) {
    shape[field.name] = ruleFor(field);
  }
  return z
    .object(
      {
        data: z
          .object(shape, {
            error: (issue) =>
              issue.code === 'unrecognized_keys' ? 'This form has no such field' : 'data must be an object with the form fields',
          })
          .strict(),
      },
      {
        error: (issue) =>
          issue.code === 'unrecognized_keys' ? 'Only "data" is allowed at the top level' : 'Body must be a JSON object',
      },
    )
    .strict();
}

// Idempotency keys come from the widget script (a random UUID per form send).
export const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_\-:.]{8,100}$/, 'Idempotency-Key must be 8 to 100 letters, numbers or - _ : .');
