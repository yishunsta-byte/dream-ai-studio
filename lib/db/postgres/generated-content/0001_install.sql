-- Uses the existing reference-analysis publication operator registry.
BEGIN;
CREATE TABLE public.generated_contents (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  description text NOT NULL CHECK (char_length(description) <= 1000),
  kind text NOT NULL CHECK (kind IN ('image', 'music', 'video')),
  media_url text NOT NULL CHECK (char_length(media_url) <= 2048 AND media_url ~ '^https://[^/@[:space:]#]+(/[^[:space:]#]*)?$'),
  published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.generated_contents ENABLE ROW LEVEL SECURITY;
CREATE INDEX generated_contents_public_list ON public.generated_contents (created_at DESC, id) WHERE published;
CREATE INDEX generated_contents_owner_list ON public.generated_contents (owner_id, created_at DESC, id);

REVOKE ALL ON TABLE public.generated_contents FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, revision, title, description, kind, media_url, published, created_at) ON public.generated_contents TO anon, authenticated;
GRANT SELECT (owner_id) ON public.generated_contents TO authenticated;
GRANT INSERT (id, title, description, kind, media_url) ON public.generated_contents TO authenticated;
GRANT UPDATE (revision, title, description, kind, media_url, published) ON public.generated_contents TO authenticated;
GRANT DELETE ON public.generated_contents TO authenticated;

CREATE POLICY generated_contents_public_read ON public.generated_contents
  FOR SELECT TO anon USING (published);
CREATE POLICY generated_contents_operator_read ON public.generated_contents
  FOR SELECT TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND (SELECT dream_reference_analysis.can_publish()));
CREATE POLICY generated_contents_operator_insert ON public.generated_contents
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = (SELECT auth.uid()) AND NOT published AND (SELECT dream_reference_analysis.can_publish()));
CREATE POLICY generated_contents_operator_update ON public.generated_contents
  FOR UPDATE TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND (SELECT dream_reference_analysis.can_publish()))
  WITH CHECK (owner_id = (SELECT auth.uid()) AND (SELECT dream_reference_analysis.can_publish()));
CREATE POLICY generated_contents_operator_delete ON public.generated_contents
  FOR DELETE TO authenticated
  USING (owner_id = (SELECT auth.uid()) AND NOT published AND (SELECT dream_reference_analysis.can_publish()));
COMMIT;
