import { Prisma, type NotificationStatus, type PrismaClient } from '@prisma/client';

// What an owner sees for one submission. The visitor IP, the idempotency key and the
// request fingerprint stay out: the owner doesn't need them.
export interface SubmissionRow {
  id: string;
  createdAt: Date;
  data: Prisma.JsonValue;
  country: string | null;
  city: string | null;
  geoSource: string | null;
  notificationStatus: NotificationStatus;
}

// Position in the newest-first list: the last row the owner has already seen.
export interface SubmissionCursor {
  createdAt: Date;
  id: string;
}

export interface DashboardCounts {
  total: number;
  inPeriod: number;
  perDay: { day: string; count: number }[];
  perWidget: { widgetId: string; title: string; isActive: boolean; total: number; inPeriod: number }[];
  countries: { country: string | null; count: number }[];
  notifications: { status: NotificationStatus; count: number }[];
}

// OWNER reads for the dashboard. Every method takes ownerId and every query filters by the
// widget's ownerId, so one owner can never see another owner's submissions or counts.
export interface DashboardRepository {
  ownsWidget(ownerId: string, widgetId: string): Promise<boolean>;
  listSubmissions(
    ownerId: string,
    widgetId: string,
    options: { limit: number; after?: SubmissionCursor },
  ): Promise<SubmissionRow[]>;
  counts(ownerId: string, since: Date): Promise<DashboardCounts>;
}

const submissionColumns = {
  id: true,
  createdAt: true,
  data: true,
  country: true,
  city: true,
  geoSource: true,
  notificationStatus: true,
} satisfies Prisma.SubmissionSelect;

export function createDashboardRepository(prisma: PrismaClient): DashboardRepository {
  return {
    async ownsWidget(ownerId, widgetId) {
      const widget = await prisma.widget.findFirst({ where: { id: widgetId, ownerId }, select: { id: true } });
      return widget !== null;
    },

    listSubmissions: (ownerId, widgetId, { limit, after }) =>
      prisma.submission.findMany({
        where: {
          widgetId,
          // Checked again here, not only in ownsWidget: the owner filter is part of the query itself.
          widget: { ownerId },
          // "Older than the last row I saw". Ties on createdAt are broken by id, so no row is
          // skipped or shown twice even when two submissions share the same millisecond.
          ...(after && {
            OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }],
          }),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        select: submissionColumns,
      }),

    async counts(ownerId, since) {
      // Timestamps are stored as UTC without a time zone, so "since" goes in as a plain UTC timestamp.
      const sinceUtc = since.toISOString();
      const mine = Prisma.sql`FROM "Submission" s JOIN "Widget" w ON w.id = s."widgetId" WHERE w."ownerId" = ${ownerId}`;
      const recent = Prisma.sql`s."createdAt" >= ${sinceUtc}::timestamp`;

      const [totals, perDay, perWidget, countries, notifications] = await Promise.all([
        prisma.$queryRaw<{ total: number; inPeriod: number }[]>`
          SELECT count(*)::int AS "total", (count(*) FILTER (WHERE ${recent}))::int AS "inPeriod" ${mine}`,
        prisma.$queryRaw<{ day: string; count: number }[]>`
          SELECT to_char(date_trunc('day', s."createdAt"), 'YYYY-MM-DD') AS "day", count(*)::int AS "count"
          ${mine} AND ${recent} GROUP BY 1 ORDER BY 1`,
        // LEFT JOIN so widgets with no submissions yet still show up, with zeros.
        prisma.$queryRaw<DashboardCounts['perWidget']>`
          SELECT w.id AS "widgetId", w.title AS "title", w."isActive" AS "isActive",
                 count(s.id)::int AS "total", (count(s.id) FILTER (WHERE ${recent}))::int AS "inPeriod"
          FROM "Widget" w LEFT JOIN "Submission" s ON s."widgetId" = w.id
          WHERE w."ownerId" = ${ownerId}
          GROUP BY w.id ORDER BY "total" DESC, w."createdAt" DESC`,
        prisma.$queryRaw<DashboardCounts['countries']>`
          SELECT s.country AS "country", count(*)::int AS "count"
          ${mine} AND ${recent} GROUP BY s.country ORDER BY "count" DESC, s.country ASC NULLS LAST LIMIT 10`,
        prisma.$queryRaw<DashboardCounts['notifications']>`
          SELECT s."notificationStatus"::text AS "status", count(*)::int AS "count"
          ${mine} AND ${recent} GROUP BY 1`,
      ]);

      return {
        total: totals[0]?.total ?? 0,
        inPeriod: totals[0]?.inPeriod ?? 0,
        perDay,
        perWidget,
        countries,
        notifications,
      };
    },
  };
}
