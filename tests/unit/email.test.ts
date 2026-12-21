import { createConsoleEmailSender, createFailingEmailSender, maskEmail } from '../../src/email/emailSender';

describe('maskEmail', () => {
  it.each([
    ['visitor@example.com', 'v***@example.com'],
    ['a@b.co', 'a***@b.co'],
    ['no-at-sign', '***'],
    ['@example.com', '***'],
  ])('%s -> %s', (input, expected) => {
    expect(maskEmail(input)).toBe(expected);
  });
});

describe('email senders', () => {
  it('the console sender logs one line with the address masked', async () => {
    const lines: string[] = [];
    await createConsoleEmailSender((l) => lines.push(l)).send({ to: 'visitor@example.com', subject: 'Hi', text: 'Body', idempotencyKey: 'confirmation-email-123' });

    expect(lines).toEqual(['email: sent to v***@example.com subject="Hi" key=confirmation-email-123']);
  });

  it('the failing sender always throws', async () => {
    await expect(createFailingEmailSender().send({ to: 'a@b.co', subject: 's', text: 't', idempotencyKey: 'k' })).rejects.toThrow('EMAIL_MODE=fail');
  });
});
