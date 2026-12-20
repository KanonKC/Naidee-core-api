-- AlterTable
ALTER TABLE "venues" ADD COLUMN     "transit_tagged_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "transit_stations" (
    "id" BIGSERIAL NOT NULL,
    "osm_id" BIGINT NOT NULL,
    "name" TEXT NOT NULL,
    "name_th" TEXT,
    "line" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "refreshed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transit_stations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "venue_transit" (
    "venue_id" BIGINT NOT NULL,
    "station_id" BIGINT NOT NULL,
    "walk_min" INTEGER NOT NULL,
    "distance_m" INTEGER NOT NULL,

    CONSTRAINT "venue_transit_pkey" PRIMARY KEY ("venue_id","station_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_transit_stations_osm_line" ON "transit_stations"("osm_id", "line");

-- CreateIndex
CREATE INDEX "idx_venue_transit_venue_walk" ON "venue_transit"("venue_id", "walk_min");

-- AddForeignKey
ALTER TABLE "venue_transit" ADD CONSTRAINT "venue_transit_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "venue_transit" ADD CONSTRAINT "venue_transit_station_id_fkey" FOREIGN KEY ("station_id") REFERENCES "transit_stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
