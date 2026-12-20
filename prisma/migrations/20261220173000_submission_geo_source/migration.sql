-- Piece 5: remember which geo provider answered for each submission (null = none did).
-- AlterTable
ALTER TABLE "Submission" ADD COLUMN     "geoSource" TEXT;

