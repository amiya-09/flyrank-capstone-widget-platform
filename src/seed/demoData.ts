import type { NotificationStatus, Prisma, PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { createWidgetSchema, type CreateWidgetInput } from '../validation/widget.schemas';

// Demo data for reviewers: one owner (Sweet Crumbs Bakery), two widgets and a few days of
// submissions, so the dashboard and the bakery page have something real to show.
//
// The login below is public on purpose (it is printed and written in the README). This is
// local demo data: never run the seed against a database other people can reach.
export const DEMO_OWNER = {
  email: 'demo@sweetcrumbs.test',
  password: 'sweetcrumbs-demo-1',
  companyName: 'Sweet Crumbs Bakery',
} as const;

export interface SeedOptions {
  bcryptRounds: number;
  // The demo customer website. The newsletter widget only accepts submissions from it.
  customerSiteOrigin: string;
  // Submissions are spread over the days before this moment.
  now?: Date;
}

export interface SeedResult {
  ownerId: string;
  widgets: { id: string; title: string }[];
  submissionCount: number;
}

type DemoWidget = 'newsletter' | 'cakeOrder';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WIDGET_CREATED_DAYS_AGO: Record<DemoWidget, number> = { newsletter: 10, cakeOrder: 9 };

interface DemoSubmission {
  widget: DemoWidget;
  hoursAgo: number;
  data: Record<string, string>;
  // Documentation-only addresses (RFC 5737), never a real visitor.
  ipAddress: string;
  // Where the geo lookup "found" the visitor. Null = every provider was down: stored anyway.
  geo: { country: string; city: string; source: 'ip-api.com' | 'ipapi.co' } | null;
  email: NotificationStatus;
}

function demoWidgets(customerSiteOrigin: string): Record<DemoWidget, CreateWidgetInput> {
  // Parsed through the same schema as the API, so the seed can never create a widget
  // the API itself would refuse.
  return {
    newsletter: createWidgetSchema.parse({
      type: 'signup_form',
      title: 'Fresh bakes newsletter',
      description: 'One email a week with what is coming out of the oven.',
      buttonText: 'Sign me up',
      fields: [
        { name: 'email', label: 'Your email', kind: 'email', required: true },
        { name: 'firstName', label: 'First name', kind: 'text', maxLength: 60 },
      ],
      displayOptions: {
        position: 'inline',
        primaryColor: '#b45309',
        successMessage: 'Thanks! Your first email arrives on Friday.',
      },
      allowedOrigins: [customerSiteOrigin],
    }),
    cakeOrder: createWidgetSchema.parse({
      type: 'popover',
      title: 'Order a custom cake',
      description: 'Tell us what you need and we will call you back.',
      buttonText: 'Send request',
      fields: [
        { name: 'name', label: 'Your name', kind: 'text', required: true, maxLength: 80 },
        { name: 'email', label: 'Email', kind: 'email', required: true },
        { name: 'phone', label: 'Phone', kind: 'tel', maxLength: 20 },
        { name: 'message', label: 'What would you like?', kind: 'textarea', required: true, maxLength: 1000 },
      ],
      displayOptions: { position: 'bottom-right', primaryColor: '#be185d' },
      // Empty: any website may embed it.
      allowedOrigins: [],
    }),
  };
}

const SUBMISSIONS: DemoSubmission[] = [
  {
    widget: 'newsletter',
    hoursAgo: 2,
    data: { email: 'priya@example.com', firstName: 'Priya' },
    ipAddress: '203.0.113.10',
    geo: { country: 'India', city: 'Jaipur', source: 'ip-api.com' },
    email: 'sent',
  },
  {
    widget: 'newsletter',
    hoursAgo: 5,
    data: { email: 'lukas@example.com', firstName: 'Lukas' },
    ipAddress: '203.0.113.11',
    geo: { country: 'Germany', city: 'Berlin', source: 'ip-api.com' },
    email: 'sent',
  },
  {
    widget: 'newsletter',
    hoursAgo: 26,
    data: { email: 'maya@example.com' },
    ipAddress: '198.51.100.20',
    geo: { country: 'India', city: 'Mumbai', source: 'ipapi.co' },
    email: 'sent',
  },
  {
    widget: 'newsletter',
    hoursAgo: 30,
    data: { email: 'sam@example.com', firstName: 'Sam' },
    ipAddress: '198.51.100.21',
    geo: null,
    email: 'sent',
  },
  {
    widget: 'newsletter',
    hoursAgo: 51,
    data: { email: 'olivia@example.com', firstName: 'Olivia' },
    ipAddress: '203.0.113.12',
    geo: { country: 'United States', city: 'Austin', source: 'ip-api.com' },
    email: 'failed',
  },
  {
    widget: 'newsletter',
    hoursAgo: 75,
    data: { email: 'arjun@example.com', firstName: 'Arjun' },
    ipAddress: '203.0.113.13',
    geo: { country: 'India', city: 'Jaipur', source: 'ip-api.com' },
    email: 'sent',
  },
  {
    widget: 'newsletter',
    hoursAgo: 122,
    data: { email: 'emma@example.com', firstName: 'Emma' },
    ipAddress: '198.51.100.22',
    geo: { country: 'United Kingdom', city: 'London', source: 'ipapi.co' },
    email: 'sent',
  },
  {
    widget: 'newsletter',
    hoursAgo: 150,
    data: { email: 'kenji@example.com', firstName: 'Kenji' },
    ipAddress: '203.0.113.14',
    geo: null,
    email: 'sent',
  },
  {
    widget: 'cakeOrder',
    hoursAgo: 3,
    data: {
      name: 'Riya Sharma',
      email: 'riya@example.com',
      phone: '+91 98765 43210',
      message: 'A two-layer chocolate cake for 20 people, Saturday afternoon.',
    },
    ipAddress: '203.0.113.15',
    geo: { country: 'India', city: 'Jaipur', source: 'ip-api.com' },
    email: 'sent',
  },
  {
    widget: 'cakeOrder',
    hoursAgo: 49,
    data: { name: 'Tom Becker', email: 'tom@example.com', message: 'Do you make gluten-free birthday cakes?' },
    ipAddress: '198.51.100.23',
    geo: { country: 'Germany', city: 'Munich', source: 'ipapi.co' },
    email: 'sent',
  },
  {
    widget: 'cakeOrder',
    hoursAgo: 98,
    data: {
      name: 'Ana Silva',
      email: 'ana@example.com',
      phone: '+1 512 555 0100',
      message: 'Wedding cake tasting for two, any weekday evening.',
    },
    ipAddress: '203.0.113.16',
    geo: null,
    email: 'failed',
  },
  {
    widget: 'cakeOrder',
    hoursAgo: 146,
    data: { name: 'Neha Gupta', email: 'neha@example.com', message: 'Can you write a name on a dozen cupcakes?' },
    ipAddress: '198.51.100.24',
    geo: { country: 'India', city: 'Delhi', source: 'ip-api.com' },
    email: 'sent',
  },
];

// Safe to run again: it removes only the demo owner (and their widgets and submissions)
// and builds them fresh. Other owners' data is never touched.
export async function seedDemoData(prisma: PrismaClient, options: SeedOptions): Promise<SeedResult> {
  const now = options.now ?? new Date();
  const passwordHash = await bcrypt.hash(DEMO_OWNER.password, options.bcryptRounds);
  const widgets = demoWidgets(options.customerSiteOrigin);

  return prisma.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { email: DEMO_OWNER.email } });
    if (existing) {
      // Submissions and their jobs go with the widgets (onDelete: Cascade).
      await tx.widget.deleteMany({ where: { ownerId: existing.id } });
      await tx.user.delete({ where: { id: existing.id } });
    }

    const owner = await tx.user.create({
      data: { email: DEMO_OWNER.email, passwordHash, companyName: DEMO_OWNER.companyName },
    });

    const created = {} as Record<DemoWidget, { id: string; title: string }>;
    for (const [key, input] of Object.entries(widgets) as [DemoWidget, CreateWidgetInput][]) {
      const widget = await tx.widget.create({
        data: {
          ownerId: owner.id,
          // Set by hand: inside one transaction the database's now() is the same for every row,
          // and the widgets should exist before their oldest submission (about 6 days ago).
          createdAt: new Date(now.getTime() - WIDGET_CREATED_DAYS_AGO[key] * DAY_MS),
          type: input.type,
          title: input.title,
          description: input.description ?? null,
          buttonText: input.buttonText,
          fields: input.fields as Prisma.InputJsonValue,
          displayOptions: input.displayOptions as Prisma.InputJsonValue,
          isActive: input.isActive,
          allowedOrigins: input.allowedOrigins,
        },
        select: { id: true, title: true },
      });
      created[key] = widget;
    }

    await tx.submission.createMany({
      data: SUBMISSIONS.map((s) => ({
        widgetId: created[s.widget].id,
        data: s.data,
        ipAddress: s.ipAddress,
        country: s.geo?.country ?? null,
        city: s.geo?.city ?? null,
        geoSource: s.geo?.source ?? null,
        // The emails are already "done" (sent or failed), so no background jobs are queued.
        notificationStatus: s.email,
        createdAt: new Date(now.getTime() - s.hoursAgo * HOUR_MS),
      })),
    });

    return {
      ownerId: owner.id,
      widgets: [created.newsletter, created.cakeOrder],
      submissionCount: SUBMISSIONS.length,
    };
  });
}
