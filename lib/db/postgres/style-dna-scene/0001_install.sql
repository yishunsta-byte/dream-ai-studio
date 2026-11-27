-- P2-02 A2 (candidate, local PG17 rehearsal only): a Style DNA test image becomes a scene result candidate in two steps.
--   Step 1 (this package): the kept provider image (style-dna 0006 dream_style_dna.originals) is closed as a ready, private
--   asset with the same storage rows as managed-generation 0004 commit_store (object, intent, verification, receipt, outbox).
--   Step 2 (unchanged managed-scene-result 0002): the server calls dream_scene_result.register() as dream_scene_result_app
--   with the same request id and the sha256 recorded here. This package grants nothing on register and widens no existing role.
-- Journal: style_dna_scene.assets (one asset per kept test image, reused for every scene) and style_dna_scene.candidates
-- (one row per owner + request id). A request id binds one record, test, project, scene and project revision; a different
-- binding is a conflict. One open or registered candidate per (owner, test, scene): another request id gets the registered
-- version back ("existing") or the open request id ("in_progress"). A refusal from register is kept and replayed.
-- Roles: dream_style_dna_scene_app (LOGIN set by the operator; EXECUTE on the functions below only) and the NOLOGIN,
-- non-inheriting owner dream_style_dna_scene_writer that nobody can SET ROLE to. Row policies keep every read and write to
-- dream.actor_id(), which the server sets per transaction from the verified administrator.
-- Install settings: dream.style_dna_scene.install_ref and dream.style_dna_scene.install_database (same project as register).
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
-- The prerequisites are checked by name first; tables that may be missing are only read afterwards through EXECUTE, so a
-- missing package is STYLE_DNA_SCENE_INSTALL_TARGET (never a raw catalog error) and nothing is created.
-- Lock: style-dna rollback_0006 takes ACCESS EXCLUSIVE on dream_style_dna.originals and refuses while this package exists.
-- This install holds SHARE ROW EXCLUSIVE on the same table until COMMIT, so the two never interleave: a rollback that ran
-- first leaves no table (TARGET here), and one that waits for this install sees the package (and refuses).
DO $target$
DECLARE v_ok boolean;
BEGIN
  IF current_setting('server_version_num')::int / 10000 <> 17
    OR coalesce(current_setting('dream.style_dna_scene.install_ref', true), '') !~ '^[a-z0-9]{20}$'
    OR current_database() IS DISTINCT FROM current_setting('dream.style_dna_scene.install_database', true)
    OR to_regnamespace('style_dna_scene') IS NOT NULL
    OR to_regrole('dream_style_dna_scene_app') IS NOT NULL OR to_regrole('dream_style_dna_scene_writer') IS NOT NULL
    OR to_regclass('dream_style_dna.originals') IS NULL
    OR to_regclass('dream_scene_result.installation') IS NULL
    OR to_regprocedure('dream_scene_result.register(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)') IS NULL
    OR to_regprocedure('dream.storage_raw_hash(text,text)') IS NULL THEN
    RAISE EXCEPTION 'STYLE_DNA_SCENE_INSTALL_TARGET';
  END IF;
  BEGIN
    EXECUTE 'LOCK TABLE dream_style_dna.originals IN SHARE ROW EXCLUSIVE MODE';
  EXCEPTION WHEN undefined_table THEN RAISE EXCEPTION 'STYLE_DNA_SCENE_INSTALL_TARGET';
  END;
  IF to_regclass('dream_style_dna.originals') IS NULL THEN RAISE EXCEPTION 'STYLE_DNA_SCENE_INSTALL_TARGET'; END IF;
  EXECUTE 'SELECT EXISTS (SELECT FROM dream_scene_result.installation WHERE version = 1 AND project_ref = $1)'
    INTO v_ok USING current_setting('dream.style_dna_scene.install_ref', true);
  IF NOT v_ok THEN RAISE EXCEPTION 'STYLE_DNA_SCENE_INSTALL_TARGET'; END IF;
END $target$;

CREATE ROLE dream_style_dna_scene_app NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE dream_style_dna_scene_writer NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE SCHEMA style_dna_scene;
REVOKE ALL ON SCHEMA style_dna_scene FROM PUBLIC;

CREATE TABLE style_dna_scene.installation (
  version integer PRIMARY KEY CHECK (version = 1),
  project_ref text NOT NULL CHECK (project_ref ~ '^[a-z0-9]{20}$')
);
INSERT INTO style_dna_scene.installation VALUES (1, current_setting('dream.style_dna_scene.install_ref'));

-- One protected asset per kept test image. Ids and keys are fixed before any byte is written (managed-generation 0004 rule).
CREATE TABLE style_dna_scene.assets (
  owner_id uuid NOT NULL, record_id uuid NOT NULL, test_id uuid NOT NULL,
  mime text NOT NULL CHECK (mime IN ('image/png','image/jpeg','image/webp')),
  sha256 dream.sha256 NOT NULL, size_bytes dream.safe_positive NOT NULL CHECK (size_bytes <= 16777216),
  width dream.safe_positive NOT NULL CHECK (width <= 16384), height dream.safe_positive NOT NULL CHECK (height <= 16384),
  bucket text NOT NULL CHECK (bucket ~ '^[a-z][a-z0-9-]{0,62}$'),
  policy_id text NOT NULL, policy_epoch bigint NOT NULL, policy_digest dream.sha256 NOT NULL,
  object_id uuid NOT NULL UNIQUE, asset_id uuid NOT NULL UNIQUE, intent_id uuid NOT NULL UNIQUE,
  operation_id uuid NOT NULL UNIQUE, run_id uuid NOT NULL UNIQUE, receipt_id uuid NOT NULL UNIQUE,
  publish_id uuid NOT NULL UNIQUE, reconcile_id uuid NOT NULL UNIQUE,
  incoming_key text NOT NULL, object_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), committed_at timestamptz, staging_removed_at timestamptz,
  PRIMARY KEY (owner_id, record_id, test_id),
  FOREIGN KEY (policy_id, policy_epoch, policy_digest) REFERENCES dream.storage_policy_versions (policy_id, epoch, digest)
);
CREATE INDEX style_dna_scene_staging_pending ON style_dna_scene.assets (owner_id, committed_at, object_id)
  WHERE committed_at IS NOT NULL AND staging_removed_at IS NULL;

CREATE TABLE style_dna_scene.candidates (
  owner_id uuid NOT NULL, request_id uuid NOT NULL,
  record_id uuid NOT NULL, test_id uuid NOT NULL, project_id uuid NOT NULL, scene_id uuid NOT NULL,
  project_revision bigint NOT NULL CHECK (project_revision BETWEEN 1 AND 9007199254740990),
  asset_id uuid NOT NULL REFERENCES style_dna_scene.assets (asset_id),
  state text NOT NULL CHECK (state IN ('pending','registered','existing','refused')),
  version_id uuid, version bigint, refused_code text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), finished_at timestamptz,
  -- When this request last attempted a write of the asset's staging key (recorded after the attempt returned). A write later
  -- than the asset's staging_removed_at puts the staging key back on the cleanup list (pending_cleanup).
  staged_at timestamptz,
  PRIMARY KEY (owner_id, request_id),
  FOREIGN KEY (owner_id, record_id, test_id) REFERENCES style_dna_scene.assets (owner_id, record_id, test_id),
  CHECK ((state = 'pending' AND version_id IS NULL AND version IS NULL AND refused_code IS NULL AND finished_at IS NULL)
    OR (state IN ('registered','existing') AND version_id IS NOT NULL AND version >= 1 AND refused_code IS NULL AND finished_at IS NOT NULL)
    OR (state = 'refused' AND version_id IS NULL AND version IS NULL
      AND refused_code IN ('NOT_FOUND','CONFLICT','PLAN_NOT_APPROVED','STAGE_LOCKED','ASSET_NOT_READY') AND finished_at IS NOT NULL))
);
-- The single open or registered candidate per test and scene (the "existing" answer for a new request id).
CREATE UNIQUE INDEX style_dna_scene_claim ON style_dna_scene.candidates (owner_id, test_id, scene_id) WHERE state IN ('pending','registered');

ALTER TABLE style_dna_scene.assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE style_dna_scene.assets FORCE ROW LEVEL SECURITY;
ALTER TABLE style_dna_scene.candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE style_dna_scene.candidates FORCE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA style_dna_scene FROM PUBLIC;
GRANT USAGE ON SCHEMA style_dna_scene TO dream_style_dna_scene_app, dream_style_dna_scene_writer;
GRANT SELECT ON style_dna_scene.installation TO dream_style_dna_scene_app;
GRANT SELECT, INSERT, UPDATE (committed_at, staging_removed_at) ON style_dna_scene.assets TO dream_style_dna_scene_writer;
GRANT SELECT, INSERT, UPDATE (state, version_id, version, refused_code, finished_at, staged_at) ON style_dna_scene.candidates TO dream_style_dna_scene_writer;
CREATE POLICY style_dna_scene_owner ON style_dna_scene.assets FOR ALL TO dream_style_dna_scene_writer
  USING (owner_id = (SELECT dream.actor_id())) WITH CHECK (owner_id = (SELECT dream.actor_id()));
CREATE POLICY style_dna_scene_owner ON style_dna_scene.candidates FOR ALL TO dream_style_dna_scene_writer
  USING (owner_id = (SELECT dream.actor_id())) WITH CHECK (owner_id = (SELECT dream.actor_id()));

-- Kept provider image: identity columns only (never the bytes), the caller's own rows only.
GRANT USAGE ON SCHEMA dream_style_dna TO dream_style_dna_scene_writer;
GRANT SELECT (owner_id, record_id, test_id, mime, sha256, width, height) ON dream_style_dna.originals TO dream_style_dna_scene_writer;
CREATE POLICY style_dna_scene_original_read ON dream_style_dna.originals FOR SELECT TO dream_style_dna_scene_writer
  USING (owner_id = (SELECT dream.actor_id()));

-- Storage closure: the same rows, columns and owner policies as managed-generation 0004 dream_generation_store_writer.
GRANT USAGE ON SCHEMA dream TO dream_style_dna_scene_writer;
GRANT EXECUTE ON FUNCTION dream.actor_id(), dream.storage_raw_hash(text,text), dream.storage_uuid7(uuid), dream.valid_object_key(text,uuid)
  TO dream_style_dna_scene_writer;
GRANT USAGE ON DOMAIN dream.sha256, dream.safe_positive TO dream_style_dna_scene_writer;
DO $policies$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['assets','storage_objects','upload_intents','storage_verification_operations',
    'storage_verification_runs','storage_verification_receipts','asset_receipt_state','storage_outbox']
  LOOP
    EXECUTE format('GRANT SELECT, INSERT ON dream.%I TO dream_style_dna_scene_writer', t);
    EXECUTE format('CREATE POLICY style_dna_scene_select ON dream.%I FOR SELECT TO dream_style_dna_scene_writer USING (owner_id=(SELECT dream.actor_id()))', t);
    EXECUTE format('CREATE POLICY style_dna_scene_insert ON dream.%I FOR INSERT TO dream_style_dna_scene_writer WITH CHECK (owner_id=(SELECT dream.actor_id()))', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['storage_objects','upload_intents','storage_verification_operations','storage_outbox']
  LOOP
    EXECUTE format('CREATE POLICY style_dna_scene_update ON dream.%I FOR UPDATE TO dream_style_dna_scene_writer USING (owner_id=(SELECT dream.actor_id())) WITH CHECK (owner_id=(SELECT dream.actor_id()))', t);
  END LOOP;
END $policies$;
GRANT UPDATE (lifecycle, active_generation, bucket, object_key, kind, mime, sha256, size_bytes, identity_json, identity_digest,
  publication_json, registered_asset_id, revision) ON dream.storage_objects TO dream_style_dna_scene_writer;
GRANT UPDATE (status, revision) ON dream.upload_intents, dream.storage_outbox TO dream_style_dna_scene_writer;
GRANT UPDATE (status, fence, worker_id, claimed_at, lease_until, claim_verifiers, revision, terminal_receipt_id, terminal_json,
  terminal_digest, completed_at, completed_state_revision, completed_aggregate_revision)
  ON dream.storage_verification_operations TO dream_style_dna_scene_writer;
GRANT SELECT, UPDATE (revision) ON dream.storage_policies TO dream_style_dna_scene_writer;
CREATE POLICY style_dna_scene_policy_read ON dream.storage_policies FOR SELECT TO dream_style_dna_scene_writer USING (true);
CREATE POLICY style_dna_scene_policy_lock ON dream.storage_policies FOR UPDATE TO dream_style_dna_scene_writer USING (true) WITH CHECK (false);
-- A recorded version must be the caller's own version of the bound scene with this asset as its result.
GRANT SELECT (owner_id, id, scene_id, version, result_asset_id) ON dream.scene_versions TO dream_style_dna_scene_writer;
CREATE POLICY style_dna_scene_version_read ON dream.scene_versions FOR SELECT TO dream_style_dna_scene_writer
  USING (owner_id = (SELECT dream.actor_id()));

-- An "existing" answer for a new request id checks the destination as register() does (project, current revision, live scene of
-- that project): identity, menu, archive and revision columns only. The project boundary is managed-scene-result 0003's
-- (the caller's own, live shorts projects); anything else is invisible here and answers NOT_FOUND.
GRANT SELECT (owner_id, id, menu_id, archived_at, content_revision) ON dream.projects TO dream_style_dna_scene_writer;
CREATE POLICY style_dna_scene_project_read ON dream.projects FOR SELECT TO dream_style_dna_scene_writer
  USING (owner_id = (SELECT dream.actor_id()) AND menu_id IN ('shopping-shorts','topic-shorts') AND archived_at IS NULL);
GRANT SELECT (owner_id, id, project_id, archived_at) ON dream.scenes TO dream_style_dna_scene_writer;
CREATE POLICY style_dna_scene_scene_read ON dream.scenes FOR SELECT TO dream_style_dna_scene_writer
  USING (owner_id = (SELECT dream.actor_id()));

-- Step 1a: bind the request id and reserve (or reuse) the test's asset. No storage row is written here.
CREATE FUNCTION style_dna_scene.reserve(p_request uuid, p_record uuid, p_test uuid, p_project uuid, p_scene uuid, p_revision bigint,
  p_mime text, p_sha text, p_size bigint, p_width bigint, p_height bigint, p_bucket text, p_policy text, p_ids uuid[])
RETURNS TABLE (r_state text, r_request uuid, r_asset uuid, r_sha256 text, r_committed boolean, r_incoming_key text, r_object_key text,
  r_version_id uuid, r_version bigint, r_refused text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE v_owner uuid := dream.actor_id(); c style_dna_scene.candidates%ROWTYPE; claim style_dna_scene.candidates%ROWTYPE;
  a style_dna_scene.assets%ROWTYPE; p dream.storage_policies%ROWTYPE; ext text; v_revision bigint; v_refused text;
BEGIN
  IF v_owner IS NULL OR p_request IS NULL OR p_record IS NULL OR p_test IS NULL OR p_project IS NULL OR p_scene IS NULL
    OR p_revision IS NULL OR p_revision NOT BETWEEN 1 AND 9007199254740990 THEN RAISE EXCEPTION 'STYLE_DNA_SCENE_INPUT'; END IF;
  -- One test at a time per owner: the claim, the asset and the request binding are decided under this lock.
  PERFORM pg_advisory_xact_lock(hashtextextended('style-dna-scene/' || v_owner::text || '/' || p_test::text, 0));
  SELECT * INTO c FROM style_dna_scene.candidates WHERE (owner_id, request_id) = (v_owner, p_request);
  IF FOUND THEN
    IF (c.record_id, c.test_id, c.project_id, c.scene_id, c.project_revision) IS DISTINCT FROM (p_record, p_test, p_project, p_scene, p_revision) THEN
      RETURN QUERY SELECT 'conflict'::text, c.request_id, NULL::uuid, NULL::text, NULL::boolean, NULL::text, NULL::text, NULL::uuid, NULL::bigint, NULL::text;
      RETURN;
    END IF;
    SELECT * INTO STRICT a FROM style_dna_scene.assets WHERE asset_id = c.asset_id;
    RETURN QUERY SELECT c.state, c.request_id, a.asset_id, a.sha256::text, a.committed_at IS NOT NULL, a.incoming_key, a.object_key,
      c.version_id, c.version, c.refused_code;
    RETURN;
  END IF;
  -- The kept provider image must exist for this caller and match the identity the server read from it.
  PERFORM FROM dream_style_dna.originals o WHERE (o.owner_id, o.record_id, o.test_id) = (v_owner, p_record, p_test)
    AND (o.mime, o.sha256, o.width, o.height) = (p_mime, p_sha, p_width::int, p_height::int);
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'original_missing'::text, p_request, NULL::uuid, NULL::text, NULL::boolean, NULL::text, NULL::text, NULL::uuid, NULL::bigint, NULL::text;
    RETURN;
  END IF;
  SELECT * INTO claim FROM style_dna_scene.candidates
    WHERE (owner_id, test_id, scene_id) = (v_owner, p_test, p_scene) AND state IN ('pending','registered');
  IF FOUND AND claim.state = 'pending' THEN
    RETURN QUERY SELECT 'in_progress'::text, claim.request_id, NULL::uuid, NULL::text, NULL::boolean, NULL::text, NULL::text, NULL::uuid, NULL::bigint, NULL::text;
    RETURN;
  END IF;
  SELECT * INTO a FROM style_dna_scene.assets WHERE (owner_id, record_id, test_id) = (v_owner, p_record, p_test);
  IF FOUND THEN
    IF (a.mime, a.sha256::text, a.size_bytes::bigint, a.width::bigint, a.height::bigint) IS DISTINCT FROM (p_mime, p_sha, p_size, p_width, p_height) THEN
      RAISE EXCEPTION 'STYLE_DNA_SCENE_ASSET_IDENTITY';
    END IF;
  ELSE
    SELECT * INTO p FROM dream.storage_policies WHERE policy_id = p_policy FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'STYLE_DNA_SCENE_POLICY'; END IF;
    IF cardinality(p_ids) <> 8 OR EXISTS (SELECT FROM unnest(p_ids) AS ids(id) WHERE NOT coalesce(dream.storage_uuid7(id), false))
      OR (SELECT count(DISTINCT id) FROM unnest(p_ids) AS ids(id)) <> 8 THEN RAISE EXCEPTION 'STYLE_DNA_SCENE_INPUT'; END IF;
    ext := CASE p_mime WHEN 'image/png' THEN 'png' WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/webp' THEN 'webp' END;
    INSERT INTO style_dna_scene.assets (owner_id, record_id, test_id, mime, sha256, size_bytes, width, height, bucket,
      policy_id, policy_epoch, policy_digest, object_id, asset_id, intent_id, operation_id, run_id, receipt_id, publish_id, reconcile_id,
      incoming_key, object_key)
    VALUES (v_owner, p_record, p_test, p_mime, p_sha, p_size, p_width, p_height, p_bucket, p_policy, p.epoch, p.digest,
      p_ids[1], p_ids[2], p_ids[3], p_ids[4], p_ids[5], p_ids[6], p_ids[7], p_ids[8],
      v_owner::text || '/incoming/' || p_ids[1]::text || '/' || p_ids[3]::text,
      v_owner::text || '/assets/' || p_ids[2]::text || '/' || p_sha || '.' || ext)
    RETURNING * INTO a;
  END IF;
  IF claim.request_id IS NOT NULL THEN
    -- Already registered for this test and scene. The new request's destination is checked in register()'s order first:
    -- unknown project or scene -> NOT_FOUND, other revision than the current one -> CONFLICT. The refusal is kept for this id.
    -- Read only (no row lock, SELECT columns only): this answer writes nothing to the project.
    SELECT pr.content_revision INTO v_revision FROM dream.projects pr WHERE (pr.owner_id, pr.id) = (v_owner, p_project)
      AND pr.menu_id IN ('shopping-shorts','topic-shorts') AND pr.archived_at IS NULL;
    IF NOT FOUND THEN v_refused := 'NOT_FOUND';
    ELSIF v_revision <> p_revision THEN v_refused := 'CONFLICT';
    ELSE
      PERFORM FROM dream.scenes s WHERE (s.owner_id, s.id, s.project_id) = (v_owner, p_scene, p_project) AND s.archived_at IS NULL;
      IF NOT FOUND THEN v_refused := 'NOT_FOUND'; END IF;
    END IF;
    IF v_refused IS NOT NULL THEN
      INSERT INTO style_dna_scene.candidates (owner_id, request_id, record_id, test_id, project_id, scene_id, project_revision, asset_id,
        state, refused_code, finished_at)
      VALUES (v_owner, p_request, p_record, p_test, p_project, p_scene, p_revision, a.asset_id, 'refused', v_refused, clock_timestamp())
      RETURNING * INTO c;
    ELSE
      INSERT INTO style_dna_scene.candidates (owner_id, request_id, record_id, test_id, project_id, scene_id, project_revision, asset_id,
        state, version_id, version, finished_at)
      VALUES (v_owner, p_request, p_record, p_test, p_project, p_scene, p_revision, a.asset_id, 'existing', claim.version_id, claim.version,
        clock_timestamp()) RETURNING * INTO c;
    END IF;
  ELSE
    INSERT INTO style_dna_scene.candidates (owner_id, request_id, record_id, test_id, project_id, scene_id, project_revision, asset_id, state)
    VALUES (v_owner, p_request, p_record, p_test, p_project, p_scene, p_revision, a.asset_id, 'pending') RETURNING * INTO c;
  END IF;
  RETURN QUERY SELECT c.state, c.request_id, a.asset_id, a.sha256::text, a.committed_at IS NOT NULL, a.incoming_key, a.object_key,
    c.version_id, c.version, c.refused_code;
END $fn$;

-- After every attempt to write the staging key (whatever its outcome) the request records the time, in any state: a
-- concurrent copy of the same request id may have finished (and cleaned) while this write was still on its way. Only the
-- caller's own request, only its own asset.
CREATE FUNCTION style_dna_scene.staged(p_request uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
BEGIN
  UPDATE style_dna_scene.candidates SET staged_at = clock_timestamp()
    WHERE (owner_id, request_id) = (dream.actor_id(), p_request);
  RETURN FOUND;
END $fn$;

-- Step 1b: after the bytes are read back from both keys, close the asset as ready in one transaction (commit_store shape).
CREATE FUNCTION style_dna_scene.commit(p_request uuid, p_lifetime_ms bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE v_owner uuid := dream.actor_id(); c style_dna_scene.candidates%ROWTYPE; j style_dna_scene.assets%ROWTYPE;
  stamp timestamptz; valid_until timestamptz; window_until timestamptz; now_ms bigint; window_ms bigint; expiry_ms bigint;
  identity_raw text; identity_hash text; publication text; request text; request_hash text; media_receipt text; terminal text; outbox_payload text;
BEGIN
  IF v_owner IS NULL OR p_lifetime_ms IS NULL OR p_lifetime_ms NOT BETWEEN 1 AND 2592000000 THEN RETURN false; END IF;
  SELECT * INTO c FROM style_dna_scene.candidates WHERE (owner_id, request_id) = (v_owner, p_request) AND state = 'pending';
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO STRICT j FROM style_dna_scene.assets WHERE asset_id = c.asset_id FOR UPDATE;
  IF j.committed_at IS NOT NULL THEN RETURN true; END IF;
  PERFORM FROM dream.storage_policies WHERE (policy_id, epoch, digest) = (j.policy_id, j.policy_epoch, j.policy_digest) FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  stamp := date_trunc('milliseconds', clock_timestamp());
  window_until := stamp + interval '10 minutes';
  valid_until := stamp + p_lifetime_ms * interval '1 millisecond';
  now_ms := floor(extract(epoch FROM stamp) * 1000)::bigint;
  window_ms := floor(extract(epoch FROM window_until) * 1000)::bigint;
  expiry_ms := floor(extract(epoch FROM valid_until) * 1000)::bigint;
  identity_raw := jsonb_build_object('ownerId', j.owner_id, 'assetId', j.asset_id, 'bucket', j.bucket, 'key', j.object_key,
    'providerVersion', NULL, 'kind', 'image', 'mime', j.mime, 'sha256', j.sha256, 'sizeBytes', j.size_bytes)::text;
  identity_hash := dream.storage_raw_hash('object-identity', identity_raw);
  request := jsonb_build_object('source', 'style-dna-test', 'ownerId', j.owner_id, 'recordId', j.record_id, 'testId', j.test_id,
    'sha256', j.sha256, 'sizeBytes', j.size_bytes)::text;
  request_hash := encode(sha256(convert_to(request, 'UTF8')), 'hex');
  publication := jsonb_build_object('operationId', j.operation_id, 'fence', 1, 'barrierFence', 0, 'reservedAt', now_ms,
    'claim', jsonb_build_object('workerId', p_request, 'fence', 1, 'claimedAt', now_ms, 'leaseUntil', window_ms,
      'authorizationUntil', window_ms, 'policyEpoch', j.policy_epoch, 'policyDigest', j.policy_digest, 'claimVerifiers', jsonb_build_array(p_request)),
    'identityDigest', identity_hash)::text;

  INSERT INTO dream.storage_objects (owner_id, id, reserved_asset_id, lifecycle, revision, barrier_fence, active_generation, created_at)
    VALUES (j.owner_id, j.object_id, j.asset_id, 'reserved', 0, 0, 0, stamp);
  INSERT INTO dream.upload_intents (owner_id, id, object_id, request_id, request_fingerprint, request_json, request_raw_sha,
    incoming_bucket, incoming_key, max_bytes, authorization_until, issue_envelope_until, max_issues, issue_count, status, revision, created_at)
    VALUES (j.owner_id, j.intent_id, j.object_id, j.intent_id, request_hash, request, request_hash, j.bucket, j.incoming_key, j.size_bytes,
      window_until, window_until, 1, 0, 'open', 0, stamp);
  INSERT INTO dream.storage_verification_operations (owner_id, id, object_id, intent_id, kind, generation, request_fingerprint, request_json,
    request_raw_sha, policy_id, policy_epoch, policy_digest, authorization_until, expected_state_revision, fence, status, revision, created_at)
    VALUES (j.owner_id, j.operation_id, j.object_id, j.intent_id, 'initial', 1, request_hash, request, request_hash, j.policy_id, j.policy_epoch,
      j.policy_digest, window_until, 0, 0, 'pending', 0, stamp);
  UPDATE dream.storage_verification_operations SET status = 'running', fence = 1, worker_id = p_request, claimed_at = stamp,
    lease_until = window_until, claim_verifiers = ARRAY[p_request], revision = 1 WHERE id = j.operation_id;
  UPDATE dream.upload_intents SET status = 'completion_requested', revision = 1 WHERE id = j.intent_id;
  UPDATE dream.storage_objects SET lifecycle = 'publication_reserved', active_generation = 1, bucket = j.bucket, object_key = j.object_key,
    kind = 'image', mime = j.mime, sha256 = j.sha256, size_bytes = j.size_bytes, identity_json = identity_raw,
    identity_digest = identity_hash, publication_json = publication, revision = 1 WHERE id = j.object_id;
  INSERT INTO dream.assets (owner_id, id, kind, title, role, file_path, mime, size_bytes, sha256, origin, width, height, duration_ms, created_at)
    VALUES (j.owner_id, j.asset_id, 'image', 'Style DNA test image', 'original', j.object_key, j.mime, j.size_bytes, j.sha256,
      'generated', j.width, j.height, NULL, stamp);
  UPDATE dream.storage_objects SET lifecycle = 'registered', registered_asset_id = j.asset_id, revision = 2 WHERE id = j.object_id;
  INSERT INTO dream.storage_verification_runs (owner_id, id, object_id, operation_id, generation, fence, worker_id, outcome, observed_json, observed_sha, recorded_at)
    VALUES (j.owner_id, j.run_id, j.object_id, j.operation_id, 1, 1, p_request, 'succeeded', identity_raw,
      encode(sha256(convert_to(identity_raw, 'UTF8')), 'hex'), stamp);
  media_receipt := jsonb_build_object('id', j.receipt_id, 'objectId', j.object_id, 'identity', identity_raw::jsonb, 'operationId', j.operation_id,
    'generation', 1, 'fence', 1, 'policyEpoch', j.policy_epoch, 'policyDigest', j.policy_digest,
    'source', jsonb_build_object('bucket', j.bucket, 'key', j.incoming_key, 'providerVersion', NULL),
    'media', jsonb_build_object('width', j.width, 'height', j.height, 'durationMs', NULL),
    'verifiedAt', now_ms, 'notAfter', expiry_ms, 'verifierId', p_request, 'verifierVersion', 'style-dna-original-v1', 'toolVersion', 'sharp')::text;
  INSERT INTO dream.storage_verification_receipts (owner_id, id, object_id, asset_id, operation_id, run_id, generation, fence, identity_digest,
    policy_id, policy_epoch, policy_digest, source_bucket, source_key, width, height, duration_ms, verifier_id, verifier_version, tool_version,
    verified_at, not_after, receipt_json, receipt_digest)
    VALUES (j.owner_id, j.receipt_id, j.object_id, j.asset_id, j.operation_id, j.run_id, 1, 1, identity_hash, j.policy_id, j.policy_epoch, j.policy_digest,
      j.bucket, j.incoming_key, j.width, j.height, NULL, p_request, 'style-dna-original-v1', 'sharp', stamp, valid_until, media_receipt,
      dream.storage_raw_hash('verification-receipt', media_receipt));
  terminal := jsonb_build_object('status', 'succeeded', 'receiptId', j.receipt_id)::text;
  UPDATE dream.storage_verification_operations SET status = 'succeeded', terminal_receipt_id = j.receipt_id, terminal_json = terminal,
    terminal_digest = dream.storage_raw_hash('verification-terminal', terminal), completed_at = stamp, completed_state_revision = 1,
    completed_aggregate_revision = 2, revision = 2 WHERE id = j.operation_id;
  INSERT INTO dream.asset_receipt_state (owner_id, asset_id, object_id, current_receipt_id, status, revision, updated_at)
    VALUES (j.owner_id, j.asset_id, j.object_id, j.receipt_id, 'ready', 1, stamp);
  UPDATE dream.upload_intents SET status = 'succeeded', revision = 2 WHERE id = j.intent_id;
  outbox_payload := '{"kind":"publish","which":"final"}';
  INSERT INTO dream.storage_outbox (owner_id, id, object_id, kind, target_kind, operation_id, generation, fence, barrier_fence, bucket, object_key,
    identity_digest, payload_json, payload_sha, status, attempts, revision, created_at)
    VALUES (j.owner_id, j.publish_id, j.object_id, 'publish', 'final', j.operation_id, 1, 1, 0, j.bucket, j.object_key, identity_hash,
      outbox_payload, encode(sha256(convert_to(outbox_payload, 'UTF8')), 'hex'), 'done', 0, 0, stamp);
  outbox_payload := '{"kind":"reconcile","which":"incoming"}';
  INSERT INTO dream.storage_outbox (owner_id, id, object_id, kind, target_kind, fence, barrier_fence, intent_id, bucket, object_key,
    payload_json, payload_sha, status, attempts, revision, created_at)
    VALUES (j.owner_id, j.reconcile_id, j.object_id, 'reconcile', 'incoming', 0, 0, j.intent_id, j.bucket, j.incoming_key, outbox_payload,
      encode(sha256(convert_to(outbox_payload, 'UTF8')), 'hex'), 'pending', 0, 0, stamp);
  UPDATE style_dna_scene.assets SET committed_at = stamp WHERE asset_id = j.asset_id;
  -- Existing deferred guards must run while the confined role and tenant are active.
  SET CONSTRAINTS ALL IMMEDIATE;
  RETURN true;
END $fn$;

-- Step 2 result: the register() answer for this request id (a created or replayed version, or a refusal) is recorded once.
CREATE FUNCTION style_dna_scene.finish(p_request uuid, p_version_id uuid, p_version bigint, p_refused text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE v_owner uuid := dream.actor_id(); c style_dna_scene.candidates%ROWTYPE;
BEGIN
  SELECT * INTO c FROM style_dna_scene.candidates WHERE (owner_id, request_id) = (v_owner, p_request) FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF c.state <> 'pending' THEN
    RETURN CASE WHEN (c.version_id, c.refused_code) IS NOT DISTINCT FROM (p_version_id, p_refused) THEN c.state ELSE 'conflict' END;
  END IF;
  IF p_refused IS NOT NULL THEN
    UPDATE style_dna_scene.candidates SET state = 'refused', refused_code = p_refused, finished_at = clock_timestamp()
      WHERE (owner_id, request_id) = (v_owner, p_request);
    RETURN 'refused';
  END IF;
  PERFORM FROM dream.scene_versions v WHERE (v.owner_id, v.id, v.scene_id, v.result_asset_id, v.version) = (v_owner, p_version_id, c.scene_id, c.asset_id, p_version);
  IF NOT FOUND THEN RETURN 'mismatch'; END IF;
  UPDATE style_dna_scene.candidates SET state = 'registered', version_id = p_version_id, version = p_version, finished_at = clock_timestamp()
    WHERE (owner_id, request_id) = (v_owner, p_request);
  RETURN 'registered';
END $fn$;

-- Staging cleanup after a commit (the caller's own rows): the next pending incoming key, then its notice is closed.
-- A committed asset is on the list until its staging key is removed, and again whenever a request recorded a staging write
-- after that removal (a slow write landing after another request's cleanup). r_since is taken before the caller deletes:
-- finish_cleanup marks only writes recorded up to then as removed, so a write recorded later keeps the asset on the list.
CREATE FUNCTION style_dna_scene.pending_cleanup() RETURNS TABLE (object_id uuid, bucket text, incoming_key text, r_since timestamptz)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $fn$
  SELECT a.object_id, a.bucket, a.incoming_key, clock_timestamp() FROM style_dna_scene.assets a
    WHERE a.owner_id = dream.actor_id() AND a.committed_at IS NOT NULL
      AND (a.staging_removed_at IS NULL OR EXISTS (SELECT FROM style_dna_scene.candidates x
        WHERE (x.owner_id, x.asset_id) = (a.owner_id, a.asset_id) AND x.staged_at > a.staging_removed_at))
    ORDER BY a.committed_at, a.object_id LIMIT 1
$fn$;
CREATE FUNCTION style_dna_scene.finish_cleanup(p_object uuid, p_since timestamptz) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $fn$
DECLARE j style_dna_scene.assets%ROWTYPE;
BEGIN
  IF p_since IS NULL OR p_since > clock_timestamp() THEN RAISE EXCEPTION 'STYLE_DNA_SCENE_INPUT'; END IF;
  SELECT * INTO j FROM style_dna_scene.assets WHERE owner_id = dream.actor_id() AND object_id = p_object
    AND committed_at IS NOT NULL AND committed_at <= p_since FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF j.staging_removed_at IS NULL THEN
    -- The first removal closes the reconcile notice written by commit (a later re-removal finds it already done).
    UPDATE dream.storage_outbox SET status = 'done', revision = revision + 1
      WHERE (owner_id, id, object_id, intent_id, bucket, object_key) = (j.owner_id, j.reconcile_id, j.object_id, j.intent_id, j.bucket, j.incoming_key)
        AND kind = 'reconcile' AND target_kind = 'incoming' AND status = 'pending';
    IF NOT FOUND THEN RAISE EXCEPTION 'STYLE_DNA_SCENE_CLEANUP_NOTICE'; END IF;
  ELSIF j.staging_removed_at >= p_since THEN RETURN;
  END IF;
  UPDATE style_dna_scene.assets SET staging_removed_at = p_since WHERE asset_id = j.asset_id;
END $fn$;

REVOKE ALL ON FUNCTION style_dna_scene.reserve(uuid,uuid,uuid,uuid,uuid,bigint,text,text,bigint,bigint,bigint,text,text,uuid[]),
  style_dna_scene.commit(uuid,bigint), style_dna_scene.finish(uuid,uuid,bigint,text),
  style_dna_scene.pending_cleanup(), style_dna_scene.finish_cleanup(uuid,timestamptz), style_dna_scene.staged(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION style_dna_scene.reserve(uuid,uuid,uuid,uuid,uuid,bigint,text,text,bigint,bigint,bigint,text,text,uuid[]),
  style_dna_scene.commit(uuid,bigint), style_dna_scene.finish(uuid,uuid,bigint,text),
  style_dna_scene.pending_cleanup(), style_dna_scene.finish_cleanup(uuid,timestamptz), style_dna_scene.staged(uuid) TO dream_style_dna_scene_app;
GRANT CREATE ON SCHEMA style_dna_scene TO dream_style_dna_scene_writer;
DO $ownership$ BEGIN
  EXECUTE format('GRANT dream_style_dna_scene_writer TO %I WITH ADMIN FALSE, INHERIT FALSE, SET TRUE', current_user);
END $ownership$;
ALTER FUNCTION style_dna_scene.reserve(uuid,uuid,uuid,uuid,uuid,bigint,text,text,bigint,bigint,bigint,text,text,uuid[]) OWNER TO dream_style_dna_scene_writer;
ALTER FUNCTION style_dna_scene.commit(uuid,bigint) OWNER TO dream_style_dna_scene_writer;
ALTER FUNCTION style_dna_scene.finish(uuid,uuid,bigint,text) OWNER TO dream_style_dna_scene_writer;
ALTER FUNCTION style_dna_scene.pending_cleanup() OWNER TO dream_style_dna_scene_writer;
ALTER FUNCTION style_dna_scene.finish_cleanup(uuid,timestamptz) OWNER TO dream_style_dna_scene_writer;
ALTER FUNCTION style_dna_scene.staged(uuid) OWNER TO dream_style_dna_scene_writer;
REVOKE CREATE ON SCHEMA style_dna_scene FROM dream_style_dna_scene_writer;
DO $ownership$ BEGIN
  EXECUTE format('REVOKE dream_style_dna_scene_writer FROM %I', current_user);
END $ownership$;

-- Scope: the login holds no table privilege outside the installation row, nobody can become the writer, and register keeps
-- exactly its 0002 grantees (this package never touches it).
DO $scope$
BEGIN
  -- The creating installer keeps PostgreSQL's implicit ADMIN-only membership (no SET, no INHERIT), as in managed-scene-result 0002.
  IF EXISTS (SELECT FROM pg_auth_members m WHERE m.roleid IN (to_regrole('dream_style_dna_scene_writer'), to_regrole('dream_style_dna_scene_app'))
      AND (m.set_option OR m.inherit_option))
    OR EXISTS (SELECT FROM pg_auth_members m WHERE m.member IN (to_regrole('dream_style_dna_scene_writer'), to_regrole('dream_style_dna_scene_app'))) THEN
    RAISE EXCEPTION 'STYLE_DNA_SCENE_SCOPE' USING DETAIL = 'membership';
  END IF;
  IF EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('dream','dream_style_dna','style_dna_scene','dream_scene_result') AND c.relkind IN ('r','v','m','p')
        AND c.oid <> 'style_dna_scene.installation'::regclass
        AND (has_table_privilege('dream_style_dna_scene_app', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          OR has_any_column_privilege('dream_style_dna_scene_app', c.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))) THEN
    RAISE EXCEPTION 'STYLE_DNA_SCENE_SCOPE' USING DETAIL = 'app table privilege';
  END IF;
  IF has_column_privilege('dream_style_dna_scene_writer', 'dream_style_dna.originals', 'image', 'SELECT') THEN
    RAISE EXCEPTION 'STYLE_DNA_SCENE_SCOPE' USING DETAIL = 'writer reads bytes';
  END IF;
  IF has_function_privilege('dream_style_dna_scene_app', 'dream_scene_result.register(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)', 'EXECUTE')
    OR has_function_privilege('dream_style_dna_scene_writer', 'dream_scene_result.register(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'STYLE_DNA_SCENE_SCOPE' USING DETAIL = 'register';
  END IF;
END $scope$;
COMMIT;
