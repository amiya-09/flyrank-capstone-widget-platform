import type { NotificationStatus } from '@prisma/client';
import { HttpError } from '../lib/httpError';
import type { DashboardRepository, SubmissionCursor, SubmissionRow } from '../repositories/dashboard.repository';

export const DEFAULT_PAGE_SIZE = 20;
export const DEFAULT_STATS_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;
const EMAIL_STATUSES: NotificationStatus[] = ['pending', 'sent', 'failed', 'skipped'];

export interface SubmissionPage {
  submissions: SubmissionRow[];
  // Pass this back as ?cursor= for the next (older) page. null = this was the last page.
  nextCursor: string | null;
}

export interface DashboardStats {
  period: { days: number; from: string; to: string; timezone: 'UTC' };
  totals: { allTime: number; inPeriod: number };
  perDay: { date: string; count: number }[];
  perWidget: { widgetId: string; title: string; isActive: boolean; allTime: number; inPeriod: number }[];
  // country null = no location (no provider answered, or a local IP).
  countries: { country: string | null; count: number }[];
  emails: Record<NotificationStatus, number>;
}

export interface DashboardService {
  listSubmissions(
    ownerId: string,
    widgetId: string,
    options: { limit?: number; cursor?: string },
  ): Promise<SubmissionPage>;
  stats(ownerId: string, options: { days?: number }): Promise<DashboardStats>;
}

// The cursor is the time and id of the last row on the page, as opaque base64url text.
// Owners just pass it back; they never need to read it.
export function encodeCursor(row: SubmissionCursor): string {
  return Buffer.from(JSON.stringify({ t: row.createdAt.toISOString(), id: row.id })).toString('base64url');
}

export function decodeCursor(cursor: string): SubmissionCursor {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (typeof parsed === 'object' && parsed !== null) {
      const { t, id } = parsed as { t?: unknown; id?: unknown };
      const createdAt = typeof t === 'string' ? new Date(t) : null;
      if (createdAt && !Number.isNaN(createdAt.getTime()) && typeof id === 'string' && id.length <= 64) {
        return { createdAt, id };
      }
    }
  } catch {
    // fall through
  }
  throw new HttpError(400, 'INVALID_CURSOR', 'cursor is not valid: use the nextCursor value from the previous page');
}

function utcDate(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

export function createDashboardService(options: { dashboard: DashboardRepository; now?: () => Date }): DashboardService {
  const { dashboard } = options;
  const now = options.now ?? (() => new Date());

  return {
    async listSubmissions(ownerId, widgetId, { limit = DEFAULT_PAGE_SIZE, cursor }) {
      // Same 404 for "doesn't exist" and "someone else's": never confirm another tenant's ids.
      if (!(await dashboard.ownsWidget(ownerId, widgetId))) {
        throw new HttpError(404, 'WIDGET_NOT_FOUND', 'Widget not found');
      }
      const after = cursor === undefined ? undefined : decodeCursor(cursor);
      // Ask for one extra row: if it comes back, there is another page.
      const rows = await dashboard.listSubmissions(ownerId, widgetId, { limit: limit + 1, after });
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return { submissions: page, nextCursor: rows.length > limit && last ? encodeCursor(last) : null };
    },

    async stats(ownerId, { days = DEFAULT_STATS_DAYS }) {
      // The period is whole UTC days: today plus the (days - 1) days before it.
      const today = Date.UTC(now().getUTCFullYear(), now().getUTCMonth(), now().getUTCDate());
      const fromTime = today - (days - 1) * DAY_MS;
      const counts = await dashboard.counts(ownerId, new Date(fromTime));

      // Every day in the period, with 0 for days without submissions, so a chart has no gaps.
      const byDay = new Map(counts.perDay.map((row) => [row.day, row.count]));
      const perDay = Array.from({ length: days }, (_, i) => {
        const date = utcDate(fromTime + i * DAY_MS);
        return { date, count: byDay.get(date) ?? 0 };
      });

      const emails = Object.fromEntries(EMAIL_STATUSES.map((status) => [status, 0])) as Record<NotificationStatus, number>;
      for (const row of counts.notifications) emails[row.status] = row.count;

      return {
        period: { days, from: utcDate(fromTime), to: utcDate(today), timezone: 'UTC' },
        totals: { allTime: counts.total, inPeriod: counts.inPeriod },
        perDay,
        perWidget: counts.perWidget.map(({ widgetId, title, isActive, total, inPeriod }) => ({
          widgetId,
          title,
          isActive,
          allTime: total,
          inPeriod,
        })),
        countries: counts.countries,
        emails,
      };
    },
  };
}
