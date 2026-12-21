export interface Email {
  to: string;
  subject: string;
  text: string;
}

// Anything that can send an email. The app only ever talks to this, so a real provider
// (SMTP, Mailpit, an email API) can replace the console one without touching business logic.
export interface EmailSender {
  send(email: Email): Promise<void>;
}

// "visitor@example.com" -> "v***@example.com". Logs never hold a full address.
export function maskEmail(address: string): string {
  const at = address.lastIndexOf('@');
  if (at <= 0) return '***';
  return `${address[0]}***${address.slice(at)}`;
}

// $0 default: "sends" by writing one line to the server log.
export function createConsoleEmailSender(log: (line: string) => void = (l) => console.log(l)): EmailSender {
  return {
    async send(email) {
      log(`email: sent to ${maskEmail(email.to)} subject="${email.subject}"`);
    },
  };
}

// For demos and tests of the "email is down" path (EMAIL_MODE=fail): every send fails.
export function createFailingEmailSender(): EmailSender {
  return {
    async send() {
      throw new Error('email provider unavailable (EMAIL_MODE=fail)');
    },
  };
}
