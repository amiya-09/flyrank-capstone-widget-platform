import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { DEMO_OWNER, seedDemoData } from './demoData';

// npm run seed (or, inside the Docker container: node dist/seed/run.js)
// Fills the database named by DATABASE_URL with the demo owner, widgets and submissions.
loadDotenv({ quiet: true });

const settings = z
  .object({
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
    PUBLIC_BASE_URL: z.url().default('http://localhost:3000'),
    CUSTOMER_SITE_PORT: z.coerce.number().int().positive().default(4000),
  })
  .parse(process.env);

async function main(): Promise<void> {
  const customerSite = `http://localhost:${settings.CUSTOMER_SITE_PORT}`;
  const result = await seedDemoData(prisma, {
    bcryptRounds: settings.BCRYPT_ROUNDS,
    customerSiteOrigin: customerSite,
  });
  const [newsletter, cakeOrder] = result.widgets;
  const api = settings.PUBLIC_BASE_URL;

  // The demo login is public demo data (also in the README), so printing it is fine.
  console.log(`Seeded ${DEMO_OWNER.companyName}: 2 widgets, ${result.submissionCount} submissions.

  Log in:      ${DEMO_OWNER.email} / ${DEMO_OWNER.password}
  Newsletter:  ${newsletter?.id}  (only accepts ${customerSite})
  Cake order:  ${cakeOrder?.id}  (any website)

  See it on the bakery page:  ${customerSite}/?widget=${newsletter?.id}
  Get a token:  curl -s -X POST ${api}/auth/login -H 'Content-Type: application/json' \\
                  -d '{"email":"${DEMO_OWNER.email}","password":"${DEMO_OWNER.password}"}'
  Then:         curl -s ${api}/dashboard/stats -H "Authorization: Bearer <token>"`);
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
