import type { PrismaClient } from '@prisma/client';
import type { EmailSender } from '../email/emailSender';
import type { JobHandler } from '../jobs/worker';
import type { WidgetField } from '../validation/widget.schemas';

export const CONFIRMATION_EMAIL = 'confirmation_email';

// The job handler for "send the visitor a thank-you email".
// It only ever changes notificationStatus on the submission; the submission itself was saved
// (and the visitor answered) before this runs, so an email problem can never undo it.
export function createConfirmationEmailHandler(deps: { prisma: PrismaClient; email: EmailSender }): JobHandler {
  const { prisma, email } = deps;

  return {
    async run(job) {
      const submission = await prisma.submission.findUnique({
        where: { id: job.submissionId },
        select: { data: true, widget: { select: { title: true, fields: true } } },
      });
      if (!submission) return; // deleted meanwhile (its job would normally be deleted too)

      // The address the visitor typed into the form's first email field.
      const emailField = (submission.widget.fields as WidgetField[]).find((field) => field.kind === 'email');
      const to = emailField ? (submission.data as Record<string, unknown>)[emailField.name] : undefined;
      if (typeof to !== 'string' || to === '') {
        await prisma.submission.update({ where: { id: job.submissionId }, data: { notificationStatus: 'skipped' } });
        return;
      }

      await email.send({
        to,
        subject: `Thanks for signing up: ${submission.widget.title}`,
        text: `Thanks! We've received your details for "${submission.widget.title}".`,
        // Stable across retries of this job, so a provider can drop a duplicate send.
        idempotencyKey: `confirmation-email-${job.id}`,
      });
      await prisma.submission.update({ where: { id: job.submissionId }, data: { notificationStatus: 'sent' } });
    },

    async onGiveUp(job) {
      await prisma.submission.updateMany({ where: { id: job.submissionId }, data: { notificationStatus: 'failed' } });
    },
  };
}
