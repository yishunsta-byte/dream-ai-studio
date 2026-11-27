/* global console, process, URL */
// P2-02 A2 install bundle on an isolated TLS PG17 with the production installer's attributes
// (NOLOGIN INHERIT NOSUPERUSER BYPASSRLS CREATEROLE CREATEDB, CREATE on the database, auth USAGE + auth.users REFERENCES),
// Supabase's API roles (anon, authenticated, service_role BYPASSRLS, authenticator) and Style DNA 0001-0005 already applied.
// One condition per run:  --case=<none|public|global|style-schema|style-grant|style-public|style-member|gate-fault>
//   none, public       the approved order must pass through the bundle; API roles end with no access to anything new.
//   the rest           the bundle must stop before its first DDL: the catalog, read by a separate superuser connection,
//                      is identical before and after (changed objects 0).
// Run: node --conditions=react-server --import tsx tests/postgres/a2-install-bundle.pg17.mjs --case=none (P102_PG_BIN, D-drive TEMP)
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { a2InstallBundle } from "../../scripts/postgres/a2-install-bundle.ts";

const which = (process.argv.find(arg => arg.startsWith("--case=")) ?? "").slice(7);
const setups = {
  none: [],
  public: ["TABLES", "SEQUENCES", "FUNCTIONS"].map(kind =>
    `ALTER DEFAULT PRIVILEGES FOR ROLE p102_migrate IN SCHEMA public GRANT ALL ON ${kind} TO anon, authenticated, service_role`),
  global: [...["TABLES", "SEQUENCES", "FUNCTIONS"].map(kind =>
    `ALTER DEFAULT PRIVILEGES FOR ROLE p102_migrate GRANT ALL ON ${kind} TO anon, authenticated, service_role`),
    "ALTER DEFAULT PRIVILEGES FOR ROLE p102_migrate GRANT USAGE ON SCHEMAS TO anon, authenticated, service_role"],
  // A1 0006 creates originals in this existing schema.
  "style-schema": ["ALTER DEFAULT PRIVILEGES FOR ROLE p102_migrate IN SCHEMA dream_style_dna GRANT SELECT ON TABLES TO authenticated"],
  // Latent: a table grant without schema USAGE (opens as soon as USAGE does).
  "style-grant": ["GRANT SELECT ON dream_style_dna.media TO authenticated"],
  // PUBLIC: every role, the API roles included.
  "style-public": ["GRANT USAGE ON SCHEMA dream_style_dna TO PUBLIC"],
  // Inheritance: the API role inherits the Style DNA app role.
  "style-member": ["GRANT dream_style_dna_app TO anon"],
  // The gate's own catalog read fails (fault injected into the bundle text only).
  "gate-fault": [],
};
assert(Object.hasOwn(setups, which), "--case");
const passes = which === "none" || which === "public";

const harness = new URL("./managed-project-core.pg17.mjs", import.meta.url);
const original = (await readFile(harness, "utf8")).replaceAll("\r\n", "\n");
const roles = "CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE authenticator NOLOGIN";
const installer = "CREATE ROLE p102_migrate NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS CREATEROLE;";
const loop = 'for (const sql of sources) assert.equal((await admin.query(sql)).at(-1).command,"COMMIT");';
const tailStart = '  await admin.query("RESET ROLE");\n  const {rows:[catalog]}';
const tailEnd = "browserGrants:catalog.browser_grants}));";
for (const piece of [roles, installer, loop, tailStart, tailEnd]) assert.equal(original.split(piece).length, 2, piece);
const callback = Symbol.for("test.a2-install-bundle");
const patched = original
  .replace(roles, roles + "; CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS; GRANT anon, authenticated, service_role TO authenticator; "
    + "GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role")
  .replace(installer, "CREATE ROLE p102_migrate NOLOGIN INHERIT NOSUPERUSER BYPASSRLS CREATEROLE CREATEDB;")
  .replace(loop, `await globalThis[Symbol.for("test.a2-install-bundle")]({admin,connect,password,dbHost,target,projectRef});`)
  // The core-only catalog checks of the shared harness are replaced by the checks below.
  .replace(original.slice(original.indexOf(tailStart), original.indexOf(tailEnd) + tailEnd.length), '  await admin.query("RESET ROLE");');
const hook = registerHooks({
  load(url, context, next) { return url === harness.href ? { format: "module", shortCircuit: true, source: patched } : next(url, context); },
});

const api = ["anon", "authenticated", "service_role", "authenticator"];
// Independent catalog fingerprint: every non-system namespace, relation, column ACL, routine, role, membership, default ACL,
// plus the Style DNA row count and the installer session settings the bundle would set.
const snapshot = async client => (await client.query(`SELECT md5(json_build_object(
  'ns', (SELECT json_agg(json_build_array(nspname, pg_get_userbyid(nspowner), nspacl::text) ORDER BY nspname) FROM pg_namespace
    WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'),
  'rel', (SELECT json_agg(json_build_array(n.nspname, c.relname, c.relkind, pg_get_userbyid(c.relowner), c.relacl::text, c.relrowsecurity, c.relforcerowsecurity)
    ORDER BY n.nspname, c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'),
  'col', (SELECT json_agg(json_build_array(a.attrelid::regclass::text, a.attname, a.attacl::text) ORDER BY 1) FROM pg_attribute a WHERE a.attacl IS NOT NULL),
  'proc', (SELECT json_agg(json_build_array(p.oid::regprocedure::text, pg_get_userbyid(p.proowner), p.proacl::text, p.prosecdef) ORDER BY 1)
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'),
  'roles', (SELECT json_agg(json_build_array(rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolbypassrls) ORDER BY rolname)
    FROM pg_roles WHERE rolname !~ '^pg_'),
  'members', (SELECT json_agg(json_build_array(pg_get_userbyid(roleid), pg_get_userbyid(member), inherit_option, set_option, admin_option) ORDER BY 1, 2)
    FROM pg_auth_members),
  'defacl', (SELECT json_agg(json_build_array(pg_get_userbyid(defaclrole), defaclnamespace::regnamespace::text, defaclobjtype, defaclacl::text) ORDER BY 1, 2, 3)
    FROM pg_default_acl),
  'policy', (SELECT json_agg(polname ORDER BY polname) FROM pg_policy),
  'styleRows', (SELECT count(*) FROM dream_style_dna.requests)
)::text) AS fingerprint, (SELECT count(*)::int FROM pg_namespace WHERE nspname IN ('dream','dream_project_core','dream_reservation',
  'dream_scene_result','local_plan_materials','managed_project_plan','style_dna_scene')) AS target_schemas,
  (SELECT count(*)::int FROM pg_roles WHERE rolname ~ '^dream_' AND rolname NOT LIKE 'dream_style_dna_app') AS new_roles,
  to_regclass('dream_style_dna.originals') IS NOT NULL AS originals`)).rows[0];

globalThis[callback] = async ({ admin, connect, password, dbHost, target, projectRef }) => {
  // Existing production state: Style DNA 0001-0005 by the installer.
  for (const file of ["0001_install.sql", "0002_library_delete.sql", "0003_generation_recovery.sql", "0004_generation_request_model.sql",
    "0005_gpt_image_request_model.sql"]) {
    const sql = await readFile(new URL("../../lib/db/postgres/style-dna/" + file, import.meta.url), "utf8");
    assert.equal((await admin.query(sql)).at(-1).command, "COMMIT", file);
  }
  await admin.query("RESET ROLE");
  for (const sql of setups[which]) await admin.query(sql);
  await admin.query("SET ROLE p102_migrate");
  const observer = await connect("p102_root", password, dbHost, target);
  try {
    const bundle = await a2InstallBundle({ projectRef, database: target, installer: "p102_migrate",
      policy: { id: "style-dna-scene-private-v1", epoch: 1, digest: "f0a14de1d712047dea81f9114ace0378be12846923b80f31718025156ba4f555" } });
    let text = bundle.sql;
    if (which === "gate-fault") {
      const gate = "FROM pg_default_acl d LEFT JOIN";
      assert.equal(text.split(gate).length, 2);
      text = text.replace(gate, "FROM pg_default_acl_unreadable d LEFT JOIN");
    }
    const before = await snapshot(observer);
    assert.deepEqual([before.target_schemas, before.new_roles, before.originals], [0, 0, false]);
    let refusal = null;
    try { await admin.query({ text, query_timeout: 120000 }); }
    catch (error) { refusal = { code: error.code, message: error.message, detail: error.detail ?? null }; }
    await admin.query("ROLLBACK").catch(() => {});
    const after = await snapshot(observer);
    const result = { case: which, bundleSha256: bundle.sha256, files: bundle.files.length, refusal };
    if (!passes) {
      assert.notEqual(refusal, null, "the bundle must refuse");
      if (which === "gate-fault") assert.equal(refusal.code, "42P01");
      else assert.equal(refusal.message, "A2_INSTALL_ACL");
      assert.equal(after.fingerprint, before.fingerprint, "changed objects must be 0");
      assert.deepEqual([after.target_schemas, after.new_roles, after.originals], [0, 0, false]);
      Object.assign(result, { changedObjects: 0, fingerprint: after.fingerprint });
    } else {
      assert.equal(refusal, null, JSON.stringify(refusal));
      // dream_reservation belongs to core 0005, outside this bundle: six of the seven names are created.
      assert.deepEqual([after.target_schemas, after.originals], [6, true]);
      const q = async (sql, params) => (await observer.query(sql, params)).rows;
      // Same checks as the approved apply order (§3 of the production draft).
      const [state] = await q(`SELECT (SELECT count(*)::int FROM dream_scene_result.installation) AS scene_result_installation,
        (SELECT count(*)::int FROM style_dna_scene.installation) AS a2_installation,
        (SELECT array_agg(pg_get_userbyid(x.grantee)::text ORDER BY pg_get_userbyid(x.grantee)::text) FROM pg_proc f, aclexplode(f.proacl) x
          WHERE f.oid = 'dream_scene_result.register(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)'::regprocedure) AS register_acl,
        (SELECT count(*)::int FROM dream.storage_policies WHERE policy_id = 'style-dna-scene-private-v1') AS policy_rows,
        EXISTS (SELECT FROM pg_constraint WHERE conrelid = 'dream_style_dna.requests'::regclass AND conname = 'style_dna_generation_model_bound'
          AND pg_get_constraintdef(oid) LIKE '%gpt-image-2.6%') AS gpt0005,
        (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('dream','dream_project_core',
          'dream_scene_result','local_plan_materials','managed_project_plan','style_dna_scene','dream_style_dna') AND c.relkind IN ('r','p')) AS tables,
        (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('dream','dream_project_core',
          'dream_scene_result','local_plan_materials','managed_project_plan','style_dna_scene','dream_style_dna') AND c.relkind IN ('r','p')
          AND c.relrowsecurity AND c.relforcerowsecurity) AS forced`);
      assert.deepEqual([state.scene_result_installation, state.a2_installation, state.policy_rows, state.gpt0005], [1, 1, 1, true]);
      assert.deepEqual(state.register_acl, ["dream_scene_result_app", "dream_scene_result_writer"]);
      const reach = await q(`SELECT r.rolname,
        (SELECT count(*)::int FROM pg_namespace n WHERE n.nspname IN ('dream','dream_project_core','dream_scene_result','local_plan_materials',
          'managed_project_plan','style_dna_scene','dream_style_dna') AND (has_schema_privilege(r.oid, n.oid, 'USAGE') OR has_schema_privilege(r.oid, n.oid, 'CREATE'))) AS schemas,
        (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('dream','dream_project_core',
          'dream_scene_result','local_plan_materials','managed_project_plan','style_dna_scene','dream_style_dna') AND c.relkind IN ('r','p','v','S')
          AND (has_table_privilege(r.oid, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            OR has_any_column_privilege(r.oid, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))) AS tables,
        (SELECT count(*)::int FROM pg_proc f JOIN pg_namespace n ON n.oid = f.pronamespace WHERE n.nspname IN ('dream','dream_project_core',
          'dream_scene_result','local_plan_materials','managed_project_plan','style_dna_scene','dream_style_dna')
          AND EXISTS (SELECT FROM aclexplode(f.proacl) x WHERE f.proacl IS NOT NULL AND x.grantee = r.oid)) AS explicit_functions
        FROM pg_roles r WHERE r.rolname = ANY ($1) ORDER BY 1`, [api]);
      for (const row of reach) assert.deepEqual([row.schemas, row.tables, row.explicit_functions], [0, 0, 0], row.rolname);
      Object.assign(result, { state, apiReach: reach });
    }
    console.log(JSON.stringify({ stage: "a2-install-bundle", ...result }));
  } finally { await observer.end(); }
};
try { await import("./managed-project-core.pg17.mjs"); }
finally { hook.deregister(); delete globalThis[callback]; }
