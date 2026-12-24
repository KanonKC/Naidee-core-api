-- One row per on-demand walking time recalculation started from the admin dashboard.

-- CreateTable
CREATE TABLE "walking_runs" (
    "id" BIGSERIAL NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "status" TEXT NOT NULL,
    "router" TEXT NOT NULL,
    "venues_updated" INTEGER NOT NULL DEFAULT 0,
    "venues_failed" INTEGER NOT NULL DEFAULT 0,
    "venues_with_station" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "trigger" TEXT NOT NULL DEFAULT 'cron',
    "triggered_by" TEXT,

    CONSTRAINT "walking_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_walking_runs_started_at" ON "walking_runs"("started_at");
