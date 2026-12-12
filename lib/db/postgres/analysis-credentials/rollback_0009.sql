-- Reverts 0009_devkit_leases.sql: drops devkit_leases.
-- Stops (nothing changes) while any lease is still live: roll the app back first, then wait for leases to expire (60 seconds).
-- Expired leases are transient state, not records, so they go with the table.
-- Run this before rollback_0008.sql (devkit_leases references devkit_sites).
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(175840031, 2);

DO $rollback$
BEGIN
  IF to_regclass('dream_gemini_credentials.devkit_leases') IS NULL THEN
    RAISE EXCEPTION 'DEVKIT_ROLLBACK_0009_NOT_INSTALLED';
  END IF;
  -- Row security is forced, so the owner sees no rows. Lift it for this transaction only to look for live leases.
  ALTER TABLE dream_gemini_credentials.devkit_leases NO FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT FROM dream_gemini_credentials.devkit_leases WHERE expires_at > clock_timestamp()) THEN
    RAISE EXCEPTION 'DEVKIT_ROLLBACK_LEASE_ACTIVE';
  END IF;
  DROP TABLE dream_gemini_credentials.devkit_leases;
END
$rollback$;

DO $verify$
BEGIN
  IF to_regclass('dream_gemini_credentials.devkit_leases') IS NOT NULL THEN
    RAISE EXCEPTION 'Devkit lease rollback left the table behind';
  END IF;
END
$verify$;
COMMIT;
