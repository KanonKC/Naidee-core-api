-- CreateTable
CREATE TABLE "ig_sources" (
    "id" BIGSERIAL NOT NULL,
    "username" TEXT NOT NULL,
    "display_name" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_synced_at" TIMESTAMPTZ(6),
    "last_error" TEXT,
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ig_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ig_raw_posts" (
    "id" BIGSERIAL NOT NULL,
    "source_id" BIGINT NOT NULL,
    "ig_media_id" TEXT NOT NULL,
    "permalink" TEXT NOT NULL,
    "caption" TEXT,
    "media_type" TEXT NOT NULL,
    "media_url" TEXT,
    "thumbnail_url" TEXT,
    "posted_at" TIMESTAMPTZ(6) NOT NULL,
    "raw_payload" JSONB NOT NULL,
    "first_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),

    CONSTRAINT "ig_raw_posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingestion_runs" (
    "id" BIGSERIAL NOT NULL,
    "source_kind" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "status" TEXT NOT NULL,
    "sources_total" INTEGER NOT NULL DEFAULT 0,
    "sources_ok" INTEGER NOT NULL DEFAULT 0,
    "sources_failed" INTEGER NOT NULL DEFAULT 0,
    "posts_new" INTEGER NOT NULL DEFAULT 0,
    "posts_updated" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,

    CONSTRAINT "ingestion_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ig_sources_username_key" ON "ig_sources"("username");

-- CreateIndex
CREATE INDEX "idx_ig_sources_active" ON "ig_sources"("is_active", "last_synced_at");

-- CreateIndex
CREATE UNIQUE INDEX "ig_raw_posts_ig_media_id_key" ON "ig_raw_posts"("ig_media_id");

-- CreateIndex
CREATE INDEX "idx_ig_raw_posts_source_posted" ON "ig_raw_posts"("source_id", "posted_at" DESC);

-- CreateIndex
CREATE INDEX "idx_ig_raw_posts_unprocessed" ON "ig_raw_posts"("processed_at");

-- AddForeignKey
ALTER TABLE "ig_raw_posts" ADD CONSTRAINT "ig_raw_posts_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "ig_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;
