-- P2-02 A1: keep each test's provider image exactly as received (bytes, type, size, SHA-256) beside its WebP preview.
-- One row per saved test (same transaction as the preview and the record). Rows are immutable for the app (SELECT, INSERT
-- only) and go away with their preview (ON DELETE CASCADE from dream_style_dna.media), so library deletion is unchanged.
-- Bound: 16 MiB per test (the largest provider limit, FLUX.2), at most one row per test (100 tests per record).
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
DO $target$
BEGIN
  IF current_setting('server_version_num')::int / 10000 <> 17
    OR to_regrole('dream_style_dna_app') IS NULL
    OR to_regclass('dream_style_dna.media') IS NULL
    OR to_regclass('dream_style_dna.originals') IS NOT NULL
    OR NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid=to_regclass('dream_style_dna.requests')
      AND attname='generation_model' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'STYLE_DNA_ORIGINALS_TARGET';
  END IF;
END $target$;

CREATE TABLE dream_style_dna.originals (
  owner_id uuid NOT NULL,
  record_id uuid NOT NULL,
  test_id uuid NOT NULL,
  mime text NOT NULL CHECK (mime IN ('image/png','image/jpeg','image/webp')),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 16384),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 16384),
  image bytea NOT NULL CHECK (octet_length(image) BETWEEN 1 AND 16777216),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT style_dna_original_digest CHECK (encode(sha256(image),'hex') = sha256),
  CONSTRAINT style_dna_original_signature CHECK (
    (mime = 'image/png' AND substring(image FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea)
    OR (mime = 'image/jpeg' AND substring(image FROM 1 FOR 3) = '\xffd8ff'::bytea)
    OR (mime = 'image/webp' AND substring(image FROM 1 FOR 4) = '\x52494646'::bytea AND substring(image FROM 9 FOR 4) = '\x57454250'::bytea)),
  PRIMARY KEY (owner_id,record_id,test_id),
  FOREIGN KEY (owner_id,record_id,test_id) REFERENCES dream_style_dna.media (owner_id,record_id,id) ON DELETE CASCADE
);
ALTER TABLE dream_style_dna.originals ENABLE ROW LEVEL SECURITY;
ALTER TABLE dream_style_dna.originals FORCE ROW LEVEL SECURITY;
CREATE POLICY style_dna_owner ON dream_style_dna.originals FOR ALL TO dream_style_dna_app
  USING (owner_id = nullif(current_setting('dream_style_dna.owner_id',true),'')::uuid)
  WITH CHECK (owner_id = nullif(current_setting('dream_style_dna.owner_id',true),'')::uuid);
REVOKE ALL ON dream_style_dna.originals FROM PUBLIC;
GRANT SELECT, INSERT ON dream_style_dna.originals TO dream_style_dna_app;
COMMIT;
