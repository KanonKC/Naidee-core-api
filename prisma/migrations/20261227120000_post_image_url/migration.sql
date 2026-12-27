-- Our own copy of a post's picture, because Instagram's links expire after a few days.

-- AlterTable
ALTER TABLE "ig_raw_posts" ADD COLUMN "image_url" TEXT,
ADD COLUMN "image_checked_at" TIMESTAMPTZ(6);
