-- Visitor reports on events, and a log of what admins corrected so extraction mistakes can be learned from.

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "edited_fields" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "event_reports" (
    "id" BIGSERIAL NOT NULL,
    "event_id" BIGINT NOT NULL,
    "topic" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(6),
    "closed_by" TEXT,

    CONSTRAINT "event_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "correction_logs" (
    "id" BIGSERIAL NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" BIGINT NOT NULL,
    "field" TEXT NOT NULL,
    "old_value" JSONB,
    "new_value" JSONB,
    "ai_value" JSONB,
    "origin" TEXT NOT NULL,
    "event_id" BIGINT,
    "raw_post_id" BIGINT,
    "caption" TEXT,
    "posted_at" TIMESTAMPTZ(6),
    "model" TEXT,
    "prompt_hash" TEXT,
    "report_topics" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "note" TEXT,
    "actor" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "correction_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_event_reports_status" ON "event_reports"("status", "created_at");

-- CreateIndex
CREATE INDEX "idx_event_reports_event" ON "event_reports"("event_id");

-- CreateIndex
CREATE INDEX "idx_correction_logs_entity" ON "correction_logs"("entity_type", "entity_id", "field");

-- CreateIndex
CREATE INDEX "idx_correction_logs_event" ON "correction_logs"("event_id");

-- CreateIndex
CREATE INDEX "idx_correction_logs_origin_field" ON "correction_logs"("origin", "field");

-- AddForeignKey
ALTER TABLE "event_reports" ADD CONSTRAINT "event_reports_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

