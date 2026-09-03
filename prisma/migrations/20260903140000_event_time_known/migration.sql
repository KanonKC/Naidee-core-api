-- AlterTable
ALTER TABLE "events" ADD COLUMN "start_time_known" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "events" ADD COLUMN "end_time_known" BOOLEAN NOT NULL DEFAULT false;
