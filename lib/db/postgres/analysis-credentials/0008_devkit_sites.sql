-- DEVKIT-ADMIN: distribution kit (insta/blog/tistory/threads) site links and backup records.
-- Needs only 0001's schema and role; installs independently of 0002-0007.
-- Existing tables are left unchanged and only verified, so re-running is safe.
-- The kit Supabase service key is stored only with the sealKey layout (key_id, nonce, ciphertext, tag; AES-256-GCM).
-- Backup bundle bodies never enter this database; devkit_backups keeps secret-free records only.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(175840031, 2);

DO $install$
BEGIN
  IF to_regnamespace('dream_gemini_credentials') IS NULL OR to_regrole('dream_gemini_app') IS NULL THEN
    RAISE EXCEPTION 'DEVKIT_0008_NEEDS_0001';
  END IF;

  IF to_regclass('dream_gemini_credentials.devkit_sites') IS NULL THEN
    CREATE TABLE dream_gemini_credentials.devkit_sites (
      owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      kit text NOT NULL CONSTRAINT devkit_sites_kit CHECK (kit IN ('insta','blog','tistory','threads')),
      version integer NOT NULL CHECK (version >= 1),
      site_url text NOT NULL CHECK (site_url ~ '^https://[^/?#@[:space:]]+(/[^?#[:space:]]*)?$' AND octet_length(site_url) <= 300),
      supabase_url text CHECK (supabase_url ~ '^https://[a-z0-9-]+\.supabase\.co$'),
      key_id text CHECK (key_id ~ '^[A-Za-z0-9_-]{1,32}$'),
      nonce bytea CHECK (octet_length(nonce) = 12),
      ciphertext bytea CHECK (octet_length(ciphertext) BETWEEN 16 AND 2048),
      tag bytea CHECK (octet_length(tag) = 16),
      last_check jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(last_check) = 'object' AND octet_length(last_check::text) <= 4096),
      last_backup_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (owner_id, kit),
      -- The four key columns are all set or all empty; a stored key needs the kit Supabase URL.
      CONSTRAINT devkit_sites_key_all_or_none CHECK (
        (key_id IS NULL AND nonce IS NULL AND ciphertext IS NULL AND tag IS NULL)
        OR (key_id IS NOT NULL AND nonce IS NOT NULL AND ciphertext IS NOT NULL AND tag IS NOT NULL
            AND supabase_url IS NOT NULL))
    );
    ALTER TABLE dream_gemini_credentials.devkit_sites ENABLE ROW LEVEL SECURITY;
    ALTER TABLE dream_gemini_credentials.devkit_sites FORCE ROW LEVEL SECURITY;
    CREATE POLICY own_devkit_sites ON dream_gemini_credentials.devkit_sites FOR ALL TO dream_gemini_app
      USING (owner_id = nullif(current_setting('dream_gemini.owner_id', true), '')::uuid)
      WITH CHECK (owner_id = nullif(current_setting('dream_gemini.owner_id', true), '')::uuid);
    REVOKE ALL ON TABLE dream_gemini_credentials.devkit_sites FROM PUBLIC;
    GRANT SELECT, INSERT ON TABLE dream_gemini_credentials.devkit_sites TO dream_gemini_app;
    GRANT UPDATE (version,site_url,supabase_url,key_id,nonce,ciphertext,tag,last_check,last_backup_at,updated_at)
      ON dream_gemini_credentials.devkit_sites TO dream_gemini_app;
  END IF;

  IF to_regclass('dream_gemini_credentials.devkit_backups') IS NULL THEN
    CREATE TABLE dream_gemini_credentials.devkit_backups (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      kit text NOT NULL CONSTRAINT devkit_backups_kit CHECK (kit IN ('insta','blog','tistory','threads')),
      kit_version text NOT NULL CHECK (kit_version ~ '^v[0-9]{1,3}\.[0-9]{1,3}$'),
      table_counts jsonb NOT NULL CHECK (jsonb_typeof(table_counts) = 'object' AND octet_length(table_counts::text) <= 16384),
      sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
      size_bytes bigint NOT NULL CHECK (size_bytes > 0),
      storage_path text NOT NULL CHECK (storage_path ~ '^devkit/[a-z]+/[0-9a-f-]{36}\.json$'),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX devkit_backups_owner_kit_created
      ON dream_gemini_credentials.devkit_backups (owner_id, kit, created_at DESC);
    ALTER TABLE dream_gemini_credentials.devkit_backups ENABLE ROW LEVEL SECURITY;
    ALTER TABLE dream_gemini_credentials.devkit_backups FORCE ROW LEVEL SECURITY;
    CREATE POLICY own_devkit_backups ON dream_gemini_credentials.devkit_backups FOR ALL TO dream_gemini_app
      USING (owner_id = nullif(current_setting('dream_gemini.owner_id', true), '')::uuid)
      WITH CHECK (owner_id = nullif(current_setting('dream_gemini.owner_id', true), '')::uuid);
    REVOKE ALL ON TABLE dream_gemini_credentials.devkit_backups FROM PUBLIC;
    GRANT SELECT, INSERT ON TABLE dream_gemini_credentials.devkit_backups TO dream_gemini_app;
  END IF;
END
$install$;

DO $verify$
BEGIN
  IF EXISTS (
    SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE c.oid IN ('dream_gemini_credentials.devkit_sites'::regclass, 'dream_gemini_credentials.devkit_backups'::regclass)
      AND a.grantee <> c.relowner
      AND NOT (a.grantee = 'dream_gemini_app'::regrole AND a.privilege_type IN ('SELECT','INSERT') AND NOT a.is_grantable))
  -- App role column grants: UPDATE on 10 devkit_sites columns only, none on devkit_backups, DELETE nowhere.
  OR (SELECT count(*) FROM pg_attribute t CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE t.attrelid = 'dream_gemini_credentials.devkit_sites'::regclass AND t.attnum > 0
      AND a.grantee = 'dream_gemini_app'::regrole AND a.privilege_type = 'UPDATE' AND NOT a.is_grantable) <> 10
  OR (SELECT count(*) FROM pg_attribute t CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE t.attrelid = 'dream_gemini_credentials.devkit_sites'::regclass AND t.attnum > 0) <> 10
  OR EXISTS (SELECT FROM pg_attribute t
    WHERE t.attrelid = 'dream_gemini_credentials.devkit_backups'::regclass AND t.attnum > 0 AND t.attacl IS NOT NULL)
  OR NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
    WHERE oid = 'dream_gemini_credentials.devkit_sites'::regclass)
  OR NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
    WHERE oid = 'dream_gemini_credentials.devkit_backups'::regclass)
  OR NOT EXISTS (SELECT FROM pg_policy WHERE polname = 'own_devkit_sites'
    AND polrelid = 'dream_gemini_credentials.devkit_sites'::regclass)
  OR NOT EXISTS (SELECT FROM pg_policy WHERE polname = 'own_devkit_backups'
    AND polrelid = 'dream_gemini_credentials.devkit_backups'::regclass)
  OR NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'devkit_sites_key_all_or_none'
    AND conrelid = 'dream_gemini_credentials.devkit_sites'::regclass) THEN
    RAISE EXCEPTION 'Devkit site store has unexpected privileges, row security or constraints';
  END IF;
END
$verify$;
COMMIT;
