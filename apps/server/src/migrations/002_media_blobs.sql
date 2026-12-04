-- Media files for STORAGE_DRIVER=db (servers without a persistent disk). Stays empty with the local and S3 drivers.
CREATE TABLE IF NOT EXISTS media_blobs (
  key        text PRIMARY KEY,
  data       bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Ciphertext and compressed images don't shrink any further. Stored uncompressed, a range request
-- (seeking in a voice message or video) reads only the bytes it needs.
ALTER TABLE media_blobs ALTER COLUMN data SET STORAGE EXTERNAL;
