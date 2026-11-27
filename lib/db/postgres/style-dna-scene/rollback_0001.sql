-- Remove style-dna-scene 0001 only while it holds no history. A reserved or closed asset, a candidate or a registered scene
-- version is user work: with any journal row the rollback stops (STYLE_DNA_SCENE_HAS_HISTORY) and nothing changes.
-- dream.* rows, managed-scene-result and register() are never touched here.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
DO $target$
BEGIN
  IF current_setting('server_version_num')::int / 10000 <> 17 OR to_regnamespace('style_dna_scene') IS NULL
    OR to_regrole('dream_style_dna_scene_app') IS NULL OR to_regrole('dream_style_dna_scene_writer') IS NULL THEN
    RAISE EXCEPTION 'STYLE_DNA_SCENE_ROLLBACK_TARGET';
  END IF;
END $target$;
LOCK TABLE style_dna_scene.assets, style_dna_scene.candidates IN ACCESS EXCLUSIVE MODE;
ALTER TABLE style_dna_scene.assets NO FORCE ROW LEVEL SECURITY;
ALTER TABLE style_dna_scene.candidates NO FORCE ROW LEVEL SECURITY;
DO $history$
BEGIN
  IF EXISTS (SELECT FROM style_dna_scene.assets) OR EXISTS (SELECT FROM style_dna_scene.candidates) THEN
    RAISE EXCEPTION 'STYLE_DNA_SCENE_HAS_HISTORY';
  END IF;
END $history$;
DO $policies$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.oid::regclass AS rel, p.polname FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('dream','dream_style_dna') AND p.polroles = ARRAY[to_regrole('dream_style_dna_scene_writer')::oid] LOOP
    EXECUTE format('DROP POLICY %I ON %s', r.polname, r.rel);
  END LOOP;
END $policies$;
DROP SCHEMA style_dna_scene CASCADE;
REVOKE ALL ON ALL TABLES IN SCHEMA dream FROM dream_style_dna_scene_writer;
REVOKE ALL ON dream_style_dna.originals FROM dream_style_dna_scene_writer;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA dream FROM dream_style_dna_scene_writer;
REVOKE ALL ON DOMAIN dream.sha256, dream.safe_positive FROM dream_style_dna_scene_writer;
REVOKE ALL ON SCHEMA dream, dream_style_dna FROM dream_style_dna_scene_writer;
DROP ROLE dream_style_dna_scene_app;
DROP ROLE dream_style_dna_scene_writer;
COMMIT;
