-- DEVKIT-LEASE: one running backup or restore per account and kit, across server instances.
-- Needs 0008 (devkit_sites). A separate table, so 0008's own verify step (exactly 10 UPDATE columns) stays true.
-- A lease is a short-lived row: taken with one conditional upsert, renewed before each kit table, released at the end.
-- Times come only from this database's clock_timestamp(). Existing objects are left unchanged and only verified.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(175840031, 2);

DO $install$
BEGIN
  IF to_regclass('dream_gemini_credentials.devkit_sites') IS NULL OR to_regrole('dream_gemini_app') IS NULL THEN
    RAISE EXCEPTION 'DEVKIT_0009_NEEDS_0008';
  END IF;

  IF to_regclass('dream_gemini_credentials.devkit_leases') IS NULL THEN
    CREATE TABLE dream_gemini_credentials.devkit_leases (
      owner_id uuid NOT NULL,
      kit text NOT NULL,
      token uuid NOT NULL,
      op text NOT NULL CONSTRAINT devkit_leases_op CHECK (op IN ('backup','restore')),
      expires_at timestamptz NOT NULL,
      PRIMARY KEY (owner_id, kit),
      CONSTRAINT devkit_leases_site FOREIGN KEY (owner_id, kit)
        REFERENCES dream_gemini_credentials.devkit_sites(owner_id, kit) ON DELETE CASCADE
    );
    ALTER TABLE dream_gemini_credentials.devkit_leases ENABLE ROW LEVEL SECURITY;
    ALTER TABLE dream_gemini_credentials.devkit_leases FORCE ROW LEVEL SECURITY;
    CREATE POLICY own_devkit_leases ON dream_gemini_credentials.devkit_leases FOR ALL TO dream_gemini_app
      USING (owner_id = nullif(current_setting('dream_gemini.owner_id', true), '')::uuid)
      WITH CHECK (owner_id = nullif(current_setting('dream_gemini.owner_id', true), '')::uuid);
    REVOKE ALL ON TABLE dream_gemini_credentials.devkit_leases FROM PUBLIC;
    GRANT SELECT, INSERT ON TABLE dream_gemini_credentials.devkit_leases TO dream_gemini_app;
    GRANT UPDATE (token, op, expires_at) ON dream_gemini_credentials.devkit_leases TO dream_gemini_app;
  END IF;
END
$install$;

DO $verify$
BEGIN
  IF EXISTS (
    SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE c.oid = 'dream_gemini_credentials.devkit_leases'::regclass
      AND a.grantee <> c.relowner
      AND NOT (a.grantee = 'dream_gemini_app'::regrole AND a.privilege_type IN ('SELECT','INSERT') AND NOT a.is_grantable))
  -- App role column grants: UPDATE on token, op and expires_at only; DELETE nowhere.
  OR (SELECT count(*) FROM pg_attribute t CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE t.attrelid = 'dream_gemini_credentials.devkit_leases'::regclass AND t.attnum > 0
      AND a.grantee = 'dream_gemini_app'::regrole AND a.privilege_type = 'UPDATE' AND NOT a.is_grantable
      AND t.attname IN ('token','op','expires_at')) <> 3
  OR (SELECT count(*) FROM pg_attribute t CROSS JOIN LATERAL aclexplode(t.attacl) a
    WHERE t.attrelid = 'dream_gemini_credentials.devkit_leases'::regclass AND t.attnum > 0) <> 3
  OR NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class
    WHERE oid = 'dream_gemini_credentials.devkit_leases'::regclass)
  OR NOT EXISTS (SELECT FROM pg_policy WHERE polname = 'own_devkit_leases'
    AND polrelid = 'dream_gemini_credentials.devkit_leases'::regclass)
  OR NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'devkit_leases_site' AND contype = 'f'
    AND conrelid = 'dream_gemini_credentials.devkit_leases'::regclass
    AND confrelid = 'dream_gemini_credentials.devkit_sites'::regclass AND confdeltype = 'c') THEN
    RAISE EXCEPTION 'Devkit lease store has unexpected privileges, row security or constraints';
  END IF;
END
$verify$;
COMMIT;
