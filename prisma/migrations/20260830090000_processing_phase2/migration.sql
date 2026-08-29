-- AlterTable
ALTER TABLE "ig_raw_posts" ADD COLUMN "caption_hash" TEXT;

-- CreateTable
CREATE TABLE "venues" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "name_normalized" TEXT NOT NULL,
    "address_text" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "geocoded_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "venues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "events" (
    "id" BIGSERIAL NOT NULL,
    "raw_post_id" BIGINT NOT NULL,
    "venue_id" BIGINT,
    "title" TEXT,
    "start_at" TIMESTAMPTZ(6),
    "end_at" TIMESTAMPTZ(6),
    "price_text" TEXT,
    "category" TEXT,
    "registration_url" TEXT,
    "is_event" BOOLEAN NOT NULL,
    "confidence" TEXT NOT NULL,
    "review_status" TEXT NOT NULL DEFAULT 'pending',
    "extracted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processing_runs" (
    "id" BIGSERIAL NOT NULL,
    "batch_id" TEXT,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "status" TEXT NOT NULL,
    "posts_submitted" INTEGER NOT NULL DEFAULT 0,
    "posts_succeeded" INTEGER NOT NULL DEFAULT 0,
    "posts_failed" INTEGER NOT NULL DEFAULT 0,
    "events_geocoded" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "processing_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "venues_name_normalized_key" ON "venues"("name_normalized");

-- CreateIndex
CREATE UNIQUE INDEX "events_raw_post_id_key" ON "events"("raw_post_id");

-- CreateIndex
CREATE INDEX "idx_events_review_status" ON "events"("review_status");

-- CreateIndex
CREATE INDEX "idx_events_start_at" ON "events"("start_at");

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_raw_post_id_fkey" FOREIGN KEY ("raw_post_id") REFERENCES "ig_raw_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE SET NULL ON UPDATE CASCADE;
