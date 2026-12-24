-- One row per on-demand station refresh started from the admin dashboard.

-- CreateTable
CREATE TABLE "transit_runs" (
    "id" BIGSERIAL NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "status" TEXT NOT NULL,
    "stations_fetched" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "trigger" TEXT NOT NULL DEFAULT 'cron',
    "triggered_by" TEXT,

    CONSTRAINT "transit_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_transit_runs_started_at" ON "transit_runs"("started_at");
