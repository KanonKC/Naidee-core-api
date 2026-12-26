-- How the rail network joins up: neighbouring stations on a line (ride) and
-- interchanges between lines (transfer). Written by Ingestion with every
-- station refresh. Each pair is stored once; a link is two-way.

-- CreateTable
CREATE TABLE "transit_links" (
    "from_station_id" BIGINT NOT NULL,
    "to_station_id" BIGINT NOT NULL,
    "kind" TEXT NOT NULL,
    "distance_m" INTEGER NOT NULL,

    CONSTRAINT "transit_links_pkey" PRIMARY KEY ("from_station_id","to_station_id")
);

-- CreateIndex
CREATE INDEX "idx_transit_links_to" ON "transit_links"("to_station_id");

-- AddForeignKey
ALTER TABLE "transit_links" ADD CONSTRAINT "transit_links_from_station_id_fkey" FOREIGN KEY ("from_station_id") REFERENCES "transit_stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transit_links" ADD CONSTRAINT "transit_links_to_station_id_fkey" FOREIGN KEY ("to_station_id") REFERENCES "transit_stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
