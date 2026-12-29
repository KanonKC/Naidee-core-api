-- Our own copy of an account's profile picture, because Instagram's links expire after a few days.

-- AlterTable
ALTER TABLE "ig_sources" ADD COLUMN "profile_image_url" TEXT;
