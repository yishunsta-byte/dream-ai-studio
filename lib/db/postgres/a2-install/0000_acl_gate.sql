-- P2-02 A2 install bundle, step 0 (no DDL, no writes): the access gate that runs first in the installer's own session.
-- It is the first statement of the single bundle text (scripts/postgres/a2-install-bundle.ts). The bundle is sent as one
-- simple-protocol query, so an exception here (a refusal, or any failure of these catalog reads) abandons every later
-- statement: nothing below it, the first DDL included, runs.
--
-- Refuses (A2_INSTALL_ACL, problems listed in DETAIL) when:
--  1. the installer (current_user, the role that creates and first owns every new object) has default privileges that hand
--     new objects to another role: a global entry (any schema) or an entry on a schema the bundle creates objects in.
--     A global function entry granting only EXECUTE to PUBLIC equals the built-in default the packages already revoke.
--  2. a public API role (anon, authenticated, service_role, authenticator) or PUBLIC can already reach the existing
--     dream_style_dna schema that A1 0006 extends: schema USAGE/CREATE, any table/column/sequence privilege (explicit,
--     inherited or through PUBLIC; table grants count even without USAGE, they open the moment USAGE does), an explicit
--     function grant, or EXECUTE on a function they can reach through USAGE.
--  3. a public API role is a member of the installer or of an existing Style DNA role (it would inherit or SET ROLE into
--     owner or app privileges).
-- Installer and app roles (dream_style_dna_app and the roles the bundle creates) keep their privileges; only the public
-- API side is judged. It reads the catalog only and changes no setting, role or ACL.
DO $a2_acl_gate$
DECLARE
  api CONSTANT text[] := ARRAY['anon','authenticated','service_role','authenticator'];
  targets CONSTANT text[] := ARRAY['dream','dream_project_core','dream_reservation','dream_scene_result','local_plan_materials',
    'managed_project_plan','style_dna_scene','dream_style_dna'];
  installer CONSTANT oid := (SELECT oid FROM pg_roles WHERE rolname = current_user);
  style CONSTANT oid := to_regnamespace('dream_style_dna');
  problems text[];
BEGIN
  IF installer IS NULL OR style IS NULL THEN RAISE EXCEPTION 'A2_INSTALL_ACL' USING DETAIL = 'installer or dream_style_dna missing'; END IF;
  SELECT coalesce(array_agg(DISTINCT p ORDER BY p), '{}') INTO problems FROM (
    -- 1. Installer default privileges.
    SELECT 'default:' || coalesce(n.nspname, '*') || ':' || d.defaclobjtype::text || ':'
        || CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END || ':' || x.privilege_type
      FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace CROSS JOIN LATERAL aclexplode(d.defaclacl) x
      WHERE d.defaclrole = installer AND x.grantee <> d.defaclrole AND (d.defaclnamespace = 0 OR n.nspname = ANY (targets))
        AND NOT (d.defaclnamespace = 0 AND d.defaclobjtype = 'f' AND x.grantee = 0 AND x.privilege_type = 'EXECUTE')
    UNION ALL
    -- 2a. PUBLIC on the schema and its tables/sequences (explicit ACL entries; PUBLIC has no role to ask has_* about).
    SELECT 'public:schema:' || x.privilege_type FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) x
      WHERE n.oid = style AND n.nspacl IS NOT NULL AND x.grantee = 0
    UNION ALL
    SELECT 'public:' || c.relname || ':' || x.privilege_type FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) x
      WHERE c.relnamespace = style AND c.relacl IS NOT NULL AND x.grantee = 0
    UNION ALL
    SELECT 'public:' || c.relname || '.' || a.attname || ':' || x.privilege_type
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid CROSS JOIN LATERAL aclexplode(a.attacl) x
      WHERE c.relnamespace = style AND a.attacl IS NOT NULL AND x.grantee = 0
    UNION ALL
    -- 2b. API roles: effective privileges (explicit, inherited, PUBLIC).
    SELECT r.rolname || ':schema' FROM pg_roles r
      WHERE r.rolname = ANY (api) AND (has_schema_privilege(r.oid, style, 'USAGE') OR has_schema_privilege(r.oid, style, 'CREATE'))
    UNION ALL
    SELECT r.rolname || ':' || c.relname FROM pg_roles r, pg_class c
      WHERE r.rolname = ANY (api) AND c.relnamespace = style AND c.relkind IN ('r','p','v','m','f')
        AND (has_table_privilege(r.oid, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          OR has_any_column_privilege(r.oid, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))
    UNION ALL
    SELECT r.rolname || ':' || c.relname FROM pg_roles r, pg_class c
      WHERE r.rolname = ANY (api) AND c.relnamespace = style AND c.relkind = 'S' AND has_sequence_privilege(r.oid, c.oid, 'USAGE,SELECT,UPDATE')
    UNION ALL
    SELECT r.rolname || ':' || f.oid::regprocedure::text FROM pg_roles r, pg_proc f
      WHERE r.rolname = ANY (api) AND f.pronamespace = style
        AND (EXISTS (SELECT FROM aclexplode(f.proacl) x WHERE f.proacl IS NOT NULL AND x.grantee = r.oid)
          OR (has_schema_privilege(r.oid, style, 'USAGE') AND has_function_privilege(r.oid, f.oid, 'EXECUTE')))
    UNION ALL
    -- 3. API roles inside the installer or an existing Style DNA role.
    SELECT r.rolname || ':member:' || g.rolname FROM pg_roles r, pg_roles g
      WHERE r.rolname = ANY (api) AND (g.oid = installer OR g.rolname LIKE 'dream\_style\_dna%') AND pg_has_role(r.oid, g.oid, 'MEMBER')
  ) q(p);
  IF cardinality(problems) > 0 THEN
    RAISE EXCEPTION 'A2_INSTALL_ACL' USING DETAIL = array_to_string(problems, ', ');
  END IF;
END
$a2_acl_gate$;
