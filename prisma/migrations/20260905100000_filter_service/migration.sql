-- AlterTable
ALTER TABLE "ig_raw_posts" ADD COLUMN "is_event" BOOLEAN;

-- CreateIndex
CREATE INDEX "idx_ig_raw_posts_is_event" ON "ig_raw_posts"("is_event");

-- CreateTable
CREATE TABLE "filter_runs" (
    "id" BIGSERIAL NOT NULL,
    "batch_id" TEXT,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "finished_at" TIMESTAMPTZ(6),
    "status" TEXT NOT NULL,
    "posts_submitted" INTEGER NOT NULL DEFAULT 0,
    "posts_succeeded" INTEGER NOT NULL DEFAULT 0,
    "posts_failed" INTEGER NOT NULL DEFAULT 0,
    "events_found" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "filter_runs_pkey" PRIMARY KEY ("id")
);

-- Backfill: a post Processing already judged must not be paid for a second time.
-- Processing only writes an events row when it decided is_event = true, so the
-- presence of that row is the verdict.
UPDATE "ig_raw_posts" p
SET "is_event" = EXISTS (SELECT 1 FROM "events" e WHERE e."raw_post_id" = p."id")
WHERE p."processed_at" IS NOT NULL;

-- A post with no caption has nothing for the model to read. Settling it here
-- keeps it out of every future filter scan.
UPDATE "ig_raw_posts"
SET "is_event" = false
WHERE "is_event" IS NULL AND ("caption" IS NULL OR "caption" = '');
