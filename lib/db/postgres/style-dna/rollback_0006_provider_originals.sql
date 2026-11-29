-- Remove style-dna/0006 only while no provider image is kept (kept bytes are user work and are never dropped here).
-- Code first or SQL first both work: without the table the store saves tests as before (no providerImage).
-- style-dna-scene (P2-02 A2) reads this table: while that package (its schema or either of its roles) exists the rollback
-- stops with STYLE_DNA_ORIGINALS_IN_USE, even with no kept image (a kept image still answers HAS_HISTORY); roll A2 back
-- first. The check runs under the ACCESS EXCLUSIVE lock that A2's install also takes (SHARE ROW EXCLUSIVE), so an
-- install running at the same time is seen.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
DO $target$
BEGIN
  IF current_setting('server_version_num')::int / 10000 <> 17 OR to_regclass('dream_style_dna.originals') IS NULL THEN
    RAISE EXCEPTION 'STYLE_DNA_ORIGINALS_TARGET';
  END IF;
END $target$;
LOCK TABLE dream_style_dna.originals IN ACCESS EXCLUSIVE MODE;
ALTER TABLE dream_style_dna.originals NO FORCE ROW LEVEL SECURITY;
DO $rollback$
BEGIN
  IF EXISTS (SELECT FROM dream_style_dna.originals) THEN RAISE EXCEPTION 'STYLE_DNA_ORIGINALS_HAS_HISTORY'; END IF;
  IF to_regnamespace('style_dna_scene') IS NOT NULL OR to_regrole('dream_style_dna_scene_app') IS NOT NULL
    OR to_regrole('dream_style_dna_scene_writer') IS NOT NULL THEN
    RAISE EXCEPTION 'STYLE_DNA_ORIGINALS_IN_USE';
  END IF;
END $rollback$;
DROP TABLE dream_style_dna.originals;
COMMIT;
