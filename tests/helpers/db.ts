import { prisma } from '../../src/lib/prisma';

// Empties every table between tests so each test starts from a clean database.
export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe('TRUNCATE TABLE "Job", "Submission", "Widget", "User" RESTART IDENTITY CASCADE');
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}

export { prisma };
