-- Venue radius, other names of a venue, and an undoable record of merged venues.

-- AlterTable
ALTER TABLE "venues" ADD COLUMN "radius_m" INTEGER;

-- CreateTable
CREATE TABLE "venue_aliases" (
    "id" BIGSERIAL NOT NULL,
    "venue_id" BIGINT NOT NULL,
    "name" TEXT NOT NULL,
    "name_normalized" TEXT NOT NULL,
    "detail_text" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "venue_aliases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "venue_merges" (
    "id" BIGSERIAL NOT NULL,
    "source_venue_id" BIGINT NOT NULL,
    "source_name" TEXT NOT NULL,
    "target_venue_id" BIGINT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "actor" TEXT,
    "merged_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undone_at" TIMESTAMPTZ(6),

    CONSTRAINT "venue_merges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "venue_aliases_name_normalized_key" ON "venue_aliases"("name_normalized");

-- CreateIndex
CREATE INDEX "idx_venue_aliases_venue" ON "venue_aliases"("venue_id");

-- CreateIndex
CREATE INDEX "idx_venue_merges_target" ON "venue_merges"("target_venue_id");

-- AddForeignKey
ALTER TABLE "venue_aliases" ADD CONSTRAINT "venue_aliases_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "venues"("id") ON DELETE CASCADE ON UPDATE CASCADE;

