-- Admin dashboard: who started each run, run log lines, model call logs,
-- and admin-edited settings.

-- AlterTable
ALTER TABLE "ingestion_runs" ADD COLUMN "trigger" TEXT NOT NULL DEFAULT 'cron',
ADD COLUMN "triggered_by" TEXT;

-- AlterTable
ALTER TABLE "filter_runs" ADD COLUMN "trigger" TEXT NOT NULL DEFAULT 'cron',
ADD COLUMN "triggered_by" TEXT;

-- AlterTable
ALTER TABLE "processing_runs" ADD COLUMN "trigger" TEXT NOT NULL DEFAULT 'cron',
ADD COLUMN "triggered_by" TEXT;

-- CreateIndex
CREATE INDEX "idx_ingestion_runs_started_at" ON "ingestion_runs"("started_at");

-- CreateIndex
CREATE INDEX "idx_filter_runs_started_at" ON "filter_runs"("started_at");

-- CreateIndex
CREATE INDEX "idx_processing_runs_started_at" ON "processing_runs"("started_at");

-- CreateTable
CREATE TABLE "pipeline_run_logs" (
    "id" BIGSERIAL NOT NULL,
    "step" TEXT NOT NULL,
    "run_id" BIGINT NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "level" TEXT NOT NULL,
    "context" TEXT,
    "message" TEXT NOT NULL,
    "data" JSONB,
    "error" TEXT,

    CONSTRAINT "pipeline_run_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_pipeline_run_logs_run" ON "pipeline_run_logs"("step", "run_id", "at");

-- CreateTable
CREATE TABLE "llm_call_logs" (
    "id" BIGSERIAL NOT NULL,
    "step" TEXT NOT NULL,
    "run_id" BIGINT NOT NULL,
    "raw_post_id" BIGINT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "batch_id" TEXT,
    "custom_id" TEXT,
    "prompt_hash" TEXT,
    "request" JSONB,
    "response_raw" JSONB,
    "response_text" TEXT,
    "parsed" JSONB,
    "result" TEXT NOT NULL,
    "error" TEXT,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "latency_ms" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "llm_call_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_llm_call_logs_run" ON "llm_call_logs"("step", "run_id");

-- CreateIndex
CREATE INDEX "idx_llm_call_logs_raw_post" ON "llm_call_logs"("raw_post_id");

-- CreateIndex
CREATE INDEX "idx_llm_call_logs_created_at" ON "llm_call_logs"("created_at");

-- AddForeignKey
ALTER TABLE "llm_call_logs" ADD CONSTRAINT "llm_call_logs_raw_post_id_fkey" FOREIGN KEY ("raw_post_id") REFERENCES "ig_raw_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "llm_prompts" (
    "hash" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "llm_prompts_pkey" PRIMARY KEY ("hash")
);

-- CreateTable
CREATE TABLE "app_configs" (
    "key" TEXT NOT NULL,
    "value" TEXT,
    "value_encrypted" TEXT,
    "is_secret" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_by" TEXT,

    CONSTRAINT "app_configs_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "app_config_audit" (
    "id" BIGSERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actor" TEXT,
    "value_fingerprint" TEXT,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),

    CONSTRAINT "app_config_audit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_app_config_audit_at" ON "app_config_audit"("at");
