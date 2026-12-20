-- Per-widget allowed origins (CORS), idempotency keys for submissions,
-- and a (widgetId, createdAt) index for the dashboard.
-- New columns are nullable, so existing rows are unaffected and the unique index can't clash.

-- DropIndex
DROP INDEX "Submission_widgetId_idx";

-- AlterTable
ALTER TABLE "Submission" ADD COLUMN     "idempotencyKey" TEXT,
ADD COLUMN     "requestHash" TEXT;

-- AlterTable
ALTER TABLE "Widget" ADD COLUMN     "allowedOrigins" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateIndex
CREATE INDEX "Submission_widgetId_createdAt_idx" ON "Submission"("widgetId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Submission_widgetId_idempotencyKey_key" ON "Submission"("widgetId", "idempotencyKey");

