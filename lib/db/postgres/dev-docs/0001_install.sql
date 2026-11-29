BEGIN;

CREATE TABLE public.dream_dev_docs_snapshots (
  viewer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  project_id text NOT NULL CHECK (project_id ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$'),
  item_key text NOT NULL CHECK (item_key IN ('project', 'work', 'history') OR item_key ~ '^doc:[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$'),
  refreshed_at timestamptz NOT NULL,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  PRIMARY KEY (viewer_id, project_id, item_key)
);

ALTER TABLE public.dream_dev_docs_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dream_dev_docs_snapshots FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.dream_dev_docs_snapshots FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.dream_dev_docs_snapshots TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.dream_dev_docs_snapshots TO service_role;
CREATE POLICY dream_dev_docs_own_snapshot ON public.dream_dev_docs_snapshots
  FOR SELECT TO authenticated USING (viewer_id = (SELECT auth.uid()));

CREATE FUNCTION public.dream_dev_docs_publish(
  target_project text, viewers uuid[], captured_at timestamptz, entries jsonb
) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  inserted integer;
BEGIN
  IF viewers IS NULL OR cardinality(viewers) NOT BETWEEN 1 AND 30 OR captured_at IS NULL
      OR captured_at > CURRENT_TIMESTAMP + interval '1 minute'
      OR entries IS NULL OR jsonb_typeof(entries) <> 'array' OR jsonb_array_length(entries) NOT BETWEEN 3 AND 500
      OR NOT EXISTS (SELECT FROM jsonb_array_elements(entries) AS e WHERE e->>'item_key' = 'project')
      OR NOT EXISTS (SELECT FROM jsonb_array_elements(entries) AS e WHERE e->>'item_key' = 'work')
      OR NOT EXISTS (SELECT FROM jsonb_array_elements(entries) AS e WHERE e->>'item_key' = 'history') THEN
    RAISE EXCEPTION 'DEV_DOCS_INVALID_PUBLICATION' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('dream_dev_docs:' || target_project, 0));
  IF EXISTS (SELECT FROM public.dream_dev_docs_snapshots
             WHERE project_id = target_project AND refreshed_at >= captured_at) THEN
    RETURN 0;
  END IF;
  DELETE FROM public.dream_dev_docs_snapshots WHERE project_id = target_project;
  INSERT INTO public.dream_dev_docs_snapshots (viewer_id, project_id, item_key, refreshed_at, payload)
    SELECT v, target_project, e.item_key, captured_at, e.payload
    FROM (SELECT DISTINCT unnest(viewers) AS v) AS owners
    CROSS JOIN jsonb_to_recordset(entries) AS e(item_key text, payload jsonb);
  GET DIAGNOSTICS inserted = ROW_COUNT;
  RETURN inserted;
END;
$$;

REVOKE ALL ON FUNCTION public.dream_dev_docs_publish(text, uuid[], timestamptz, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.dream_dev_docs_publish(text, uuid[], timestamptz, jsonb) TO service_role;
NOTIFY pgrst, 'reload schema';

COMMIT;
