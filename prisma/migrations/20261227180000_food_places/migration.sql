-- The food map: shops read from the posts of a food source (ig_sources.kind = 'food').

-- AlterTable
ALTER TABLE "ig_sources" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'event';

-- CreateTable
CREATE TABLE "food_places" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "name_th" TEXT,
    "branch" TEXT,
    "name_key" TEXT NOT NULL,
    "branch_key" TEXT NOT NULL DEFAULT '',
    "place_queries" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "address_text" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "location_status" TEXT NOT NULL DEFAULT 'pending',
    "location_precision" TEXT,
    "in_bangkok" BOOLEAN,
    "categories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "price_min" INTEGER,
    "price_max" INTEGER,
    "price_text" TEXT,
    "is_hidden" BOOLEAN NOT NULL DEFAULT false,
    "edited_at" TIMESTAMPTZ(6),
    "merged_into_id" BIGINT,
    "transit_tagged_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "food_places_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "food_place_posts" (
    "place_id" BIGINT NOT NULL,
    "raw_post_id" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "food_place_posts_pkey" PRIMARY KEY ("place_id","raw_post_id")
);

-- CreateTable
CREATE TABLE "food_place_transit" (
    "place_id" BIGINT NOT NULL,
    "station_id" BIGINT NOT NULL,
    "walk_min" INTEGER NOT NULL,
    "distance_m" INTEGER NOT NULL,

    CONSTRAINT "food_place_transit_pkey" PRIMARY KEY ("place_id","station_id")
);

-- CreateTable
CREATE TABLE "food_runs" (
    "id" BIGSERIAL NOT NULL,
    "batch_id" TEXT,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "status" TEXT NOT NULL,
    "post_limit" INTEGER NOT NULL,
    "posts_fetched" INTEGER NOT NULL DEFAULT 0,
    "posts_new" INTEGER NOT NULL DEFAULT 0,
    "posts_submitted" INTEGER NOT NULL DEFAULT 0,
    "posts_succeeded" INTEGER NOT NULL DEFAULT 0,
    "posts_failed" INTEGER NOT NULL DEFAULT 0,
    "places_new" INTEGER NOT NULL DEFAULT 0,
    "places_geocoded" INTEGER NOT NULL DEFAULT 0,
    "places_not_found" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "trigger" TEXT NOT NULL DEFAULT 'cron',
    "triggered_by" TEXT,

    CONSTRAINT "food_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_food_places_location_status" ON "food_places"("location_status");

-- CreateIndex
CREATE INDEX "idx_food_places_merged_into" ON "food_places"("merged_into_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_food_places_key" ON "food_places"("name_key", "branch_key");

-- CreateIndex
CREATE INDEX "idx_food_place_posts_raw_post" ON "food_place_posts"("raw_post_id");

-- CreateIndex
CREATE INDEX "idx_food_place_transit_place_walk" ON "food_place_transit"("place_id", "walk_min");

-- CreateIndex
CREATE INDEX "idx_food_runs_started_at" ON "food_runs"("started_at");

-- AddForeignKey
ALTER TABLE "food_places" ADD CONSTRAINT "food_places_merged_into_id_fkey" FOREIGN KEY ("merged_into_id") REFERENCES "food_places"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "food_place_posts" ADD CONSTRAINT "food_place_posts_place_id_fkey" FOREIGN KEY ("place_id") REFERENCES "food_places"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "food_place_posts" ADD CONSTRAINT "food_place_posts_raw_post_id_fkey" FOREIGN KEY ("raw_post_id") REFERENCES "ig_raw_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "food_place_transit" ADD CONSTRAINT "food_place_transit_place_id_fkey" FOREIGN KEY ("place_id") REFERENCES "food_places"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "food_place_transit" ADD CONSTRAINT "food_place_transit_station_id_fkey" FOREIGN KEY ("station_id") REFERENCES "transit_stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

