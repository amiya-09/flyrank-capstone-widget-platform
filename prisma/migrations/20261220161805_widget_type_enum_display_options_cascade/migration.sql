-- Widget.type becomes a real enum, Widget gets displayOptions and updatedAt,
-- and deleting a widget now deletes its submissions.

-- CreateEnum
CREATE TYPE "WidgetType" AS ENUM ('signup_form', 'cta', 'popover');

-- Change "type" from TEXT to the enum IN PLACE, keeping existing values.
-- (Prisma's generated version dropped and re-added the column, which would lose every
-- widget's type, or fail outright on a table that already has rows.)
ALTER TABLE "Widget" ALTER COLUMN "type" TYPE "WidgetType" USING ("type"::"WidgetType");

-- AlterTable
ALTER TABLE "Widget" ADD COLUMN "displayOptions" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- "My widgets, newest first"
DROP INDEX "Widget_ownerId_idx";
CREATE INDEX "Widget_ownerId_createdAt_idx" ON "Widget"("ownerId", "createdAt");

-- Deleting a widget deletes its submissions
ALTER TABLE "Submission" DROP CONSTRAINT "Submission_widgetId_fkey";
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_widgetId_fkey" FOREIGN KEY ("widgetId") REFERENCES "Widget"("id") ON DELETE CASCADE ON UPDATE CASCADE;
