-- Reverts 0008_devkit_sites.sql: drops devkit_sites and devkit_backups.
-- Stops (nothing changes) while any kit site or backup record remains; this file never deletes records.
-- Remove them deliberately first, then run it.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(175840031, 2);

DO $rollback$
BEGIN
  IF to_regclass('dream_gemini_credentials.devkit_sites') IS NULL
     AND to_regclass('dream_gemini_credentials.devkit_backups') IS NULL THEN
    RAISE EXCEPTION 'DEVKIT_ROLLBACK_0008_NOT_INSTALLED';
  END IF;
  -- Row security is forced, so the owner sees no rows. Lift it for this transaction only to count leftovers.
  IF to_regclass('dream_gemini_credentials.devkit_sites') IS NOT NULL THEN
    ALTER TABLE dream_gemini_credentials.devkit_sites NO FORCE ROW LEVEL SECURITY;
    IF EXISTS (SELECT FROM dream_gemini_credentials.devkit_sites) THEN
      RAISE EXCEPTION 'DEVKIT_ROLLBACK_SITES_REMAIN';
    END IF;
  END IF;
  IF to_regclass('dream_gemini_credentials.devkit_backups') IS NOT NULL THEN
    ALTER TABLE dream_gemini_credentials.devkit_backups NO FORCE ROW LEVEL SECURITY;
    IF EXISTS (SELECT FROM dream_gemini_credentials.devkit_backups) THEN
      RAISE EXCEPTION 'DEVKIT_ROLLBACK_BACKUPS_REMAIN';
    END IF;
  END IF;
  DROP TABLE IF EXISTS dream_gemini_credentials.devkit_backups;
  DROP TABLE IF EXISTS dream_gemini_credentials.devkit_sites;
END
$rollback$;

DO $verify$
BEGIN
  IF to_regclass('dream_gemini_credentials.devkit_sites') IS NOT NULL
     OR to_regclass('dream_gemini_credentials.devkit_backups') IS NOT NULL THEN
    RAISE EXCEPTION 'Devkit rollback left a table behind';
  END IF;
END
$verify$;
COMMIT;
