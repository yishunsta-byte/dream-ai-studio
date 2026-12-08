-- ADMIN-RENDER-QUEUE-HTTPS-CANDIDATE-1208: bounded render queue for the installed
-- project HTTPS read v1 profile. Apply after 0001 as the same base table owner;
-- never as a Data API role. One row per caller: the caller's approval and at most
-- the latest 50 render jobs. Ownership, archive and approval come from the v1
-- policies; the view adds the render-kind filter, the order and the bound.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SELECT pg_advisory_xact_lock(175840031, 1);
LOCK TABLE dream.projects, dream.stage_states, dream.jobs IN SHARE UPDATE EXCLUSIVE MODE;

DO $preflight$
DECLARE
  browser_role text;
BEGIN
  IF current_setting('server_version_num')::int < 170000 THEN
    RAISE EXCEPTION 'project HTTPS render queue v2: unsupported server';
  END IF;
  IF (SELECT count(*) FROM pg_namespace
      WHERE nspowner = to_regrole(current_user) AND
       ((nspname = 'project_read' AND obj_description(oid,'pg_namespace') = 'Dream project HTTPS read candidate v1 profile') OR
        (nspname = 'project_read_private' AND obj_description(oid,'pg_namespace') = 'Dream project HTTPS read candidate v1 private'))) <> 2 OR
     (SELECT count(*) FROM pg_class
      WHERE relowner = to_regrole(current_user) AND obj_description(oid,'pg_class') = 'Dream project HTTPS read candidate v1 relation'
        AND ((relkind = 'r' AND oid = to_regclass('project_read_private.approved_users')) OR
             (relkind = 'v' AND oid IN (to_regclass('project_read_private.project_data'),
               to_regclass('project_read.project_list'),to_regclass('project_read.project_detail'))))) <> 4 OR
     (SELECT count(*) FROM pg_policy WHERE polname = 'project_https_read_v1'
       AND polrelid IN ('dream.projects'::regclass,'dream.stage_states'::regclass,'dream.jobs'::regclass)
       AND polcmd = 'r' AND polpermissive AND polroles = ARRAY['authenticated'::regrole::oid]
       AND obj_description(oid,'pg_policy') = 'Dream project HTTPS read candidate v1 policy') <> 3 THEN
    RAISE EXCEPTION 'project HTTPS render queue v2: v1 profile missing or changed';
  END IF;
  IF to_regclass('project_read.render_queue') IS NOT NULL THEN
    RAISE EXCEPTION 'project HTTPS render queue v2: render queue already exists';
  END IF;
  -- The browser role must still hold exactly the v1 job columns before this adds five.
  IF (SELECT array_agg(attname::text ORDER BY attname::text) FROM pg_attribute
      WHERE attrelid = 'dream.jobs'::regclass AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege('authenticated','dream.jobs',attnum,'SELECT')) IS DISTINCT FROM ARRAY['project_id','status'] OR
     has_table_privilege('authenticated','dream.jobs','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR
     has_any_column_privilege('authenticated','dream.jobs','INSERT,UPDATE,REFERENCES') THEN
    RAISE EXCEPTION 'project HTTPS render queue v2: unexpected job grants';
  END IF;
  FOREACH browser_role IN ARRAY ARRAY['authenticated','anon','authenticator'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = browser_role AND (rolsuper OR rolbypassrls OR rolcreaterole)) OR
       has_schema_privilege(browser_role,'dream','USAGE') OR has_schema_privilege(browser_role,'project_read_private','USAGE') THEN
      RAISE EXCEPTION 'project HTTPS render queue v2: browser role can reach a private boundary';
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_attribute
      WHERE attrelid = 'dream.jobs'::regclass AND attnum > 0 AND NOT attisdropped AND (
        (attname IN ('id','project_id') AND atttypid = 'uuid'::regtype) OR
        (attname IN ('kind','status') AND atttypid = 'text'::regtype) OR
        (attname IN ('created_at','updated_at','finished_at') AND atttypid = 'timestamptz'::regtype))) <> 7 OR
     (SELECT count(*) FROM pg_attribute
      WHERE attrelid = 'dream.jobs'::regclass AND attnotnull AND attname IN ('id','kind','status','created_at','updated_at')) <> 5 OR
     (SELECT count(*) FROM pg_attribute
      WHERE attrelid = 'dream.projects'::regclass AND attnum > 0 AND NOT attisdropped AND (
        (attname = 'id' AND atttypid = 'uuid'::regtype) OR (attname = 'title' AND atttypid = 'text'::regtype) OR
        (attname = 'archived_at' AND atttypid = 'timestamptz'::regtype))) <> 3 OR
     NOT EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'dream.projects'::regclass AND contype = 'p'
       AND conkey = ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid = 'dream.projects'::regclass AND attname = 'id')]) THEN
    RAISE EXCEPTION 'project HTTPS render queue v2: incompatible job or project columns';
  END IF;
END
$preflight$;

-- No USAGE on dream: these column grants only serve the invoker view below.
-- Payload, provider, errors and idempotency columns stay closed.
GRANT SELECT (id,kind,created_at,updated_at,finished_at) ON dream.jobs TO authenticated;

-- security_invoker: the v1 policies decide which projects and jobs exist for the caller
-- (owner = auth.uid(), not archived, explicitly approved). The view only narrows.
CREATE VIEW project_read.render_queue WITH (security_invoker = true) AS
SELECT
  EXISTS (SELECT 1 FROM project_read_private.approved_users WHERE id = (SELECT auth.uid())) AS approved,
  COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'jobId', q.id, 'projectId', q.project_id, 'projectTitle', q.title, 'status', q.status,
      'createdAt', to_char(q.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'updatedAt', to_char(q.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'finishedAt', to_char(q.finished_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      ORDER BY q.created_at DESC, q.id DESC)
    FROM (
      SELECT j.id, j.project_id, p.title, j.status, j.created_at, j.updated_at, j.finished_at
      FROM dream.jobs j JOIN dream.projects p ON p.id = j.project_id
      WHERE p.archived_at IS NULL AND j.kind IN ('render-prepare','render')
      ORDER BY j.created_at DESC, j.id DESC
      LIMIT 50
    ) AS q
  ), '[]'::jsonb) AS jobs;

COMMENT ON VIEW project_read.render_queue IS 'Dream project HTTPS render queue v2 relation';
REVOKE ALL ON TABLE project_read.render_queue FROM PUBLIC;
GRANT SELECT ON project_read.render_queue TO authenticated;

DO $verify_acl$
DECLARE browser_oid oid := 'authenticated'::regrole;
BEGIN
  IF EXISTS (
    SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a
    WHERE n.nspname IN ('project_read','project_read_private') AND a.grantee <> n.nspowner
      AND NOT (n.nspname = 'project_read' AND a.grantee = browser_oid AND a.privilege_type = 'USAGE' AND NOT a.is_grantable)
  ) OR EXISTS (
    SELECT FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE n.nspname IN ('project_read','project_read_private') AND a.grantee <> c.relowner
      AND NOT (c.relkind = 'v' AND a.grantee = browser_oid AND a.privilege_type = 'SELECT' AND NOT a.is_grantable)
  ) OR has_schema_privilege('anon','project_read','USAGE') OR has_schema_privilege('authenticator','project_read','USAGE') OR
     has_table_privilege('anon','project_read.render_queue','SELECT') OR
     (SELECT array_agg(attname::text ORDER BY attname::text) FROM pg_attribute
      WHERE attrelid = 'dream.jobs'::regclass AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege('authenticated','dream.jobs',attnum,'SELECT'))
       IS DISTINCT FROM ARRAY['created_at','finished_at','id','kind','project_id','status','updated_at'] THEN
    RAISE EXCEPTION 'project HTTPS render queue v2: unexpected effective or default grants';
  END IF;
END
$verify_acl$;
COMMIT;
