-- Saved Day Trips, shared by link without login.

-- CreateTable
CREATE TABLE "day_trips" (
    "id" BIGSERIAL NOT NULL,
    "share_token" TEXT NOT NULL,
    "edit_token_hash" TEXT NOT NULL,
    "title" TEXT,
    "trip_date" DATE NOT NULL,
    "input" JSONB NOT NULL,
    "plan" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "day_trips_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "day_trips_share_token_key" ON "day_trips"("share_token");

-- CreateIndex
CREATE INDEX "idx_day_trips_trip_date" ON "day_trips"("trip_date");
