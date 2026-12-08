// ADMIN-RENDER-QUEUE-HTTPS-CANDIDATE-1208: runs inside the reviewed T358 owned PG17 + PostgREST
// fixture (see admin-render-queue-https-stack.pg17.ts). Synthetic local accounts only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Client, Pool } from "pg";
import { adminRenderJobFromHttps, readAdminRenderQueue } from "../../lib/services/postgres/admin-render-queue";
import { serveAdminRenderQueue } from "../../lib/services/postgres/admin-render-queue-http";
import { createProjectHttpsReadRequest } from "../../lib/services/project-https-read";

type Ids = Readonly<Record<"a" | "b" | "blocked" | "first" | "second" | "another" | "archived" | "excluded", string>>;
type Deps = Readonly<{
  ids: Ids;
  asInstaller: <T>(admin: Client, operation: () => Promise<T>) => Promise<T>;
  sign: (sub: string, iss?: string) => string;
  removeV1: string;
}>;

const sql = (name: string) => readFile(new URL(`../../lib/db/postgres/project-https-read/${name}`, import.meta.url), "utf8");
const ref = "rqsyntheticrefabcdef";
const project = { ref, origin: `https://${ref}.supabase.co`, profile: "project_read", publicKey: "sb_publishable_synthetic_render_queue" };
const email = (id: string) => `${id.slice(0, 8)}@render-queue.test.invalid`;
const jobGrants = (admin: Client) => admin.query(`SELECT array_agg(attname::text ORDER BY attname::text) AS columns FROM pg_attribute
  WHERE attrelid='dream.jobs'::regclass AND attnum>0 AND NOT attisdropped
    AND has_column_privilege('authenticated','dream.jobs',attnum,'SELECT')`).then(result => result.rows[0].columns);
const exists = (admin: Client, name: string) =>
  admin.query("SELECT to_regclass($1) IS NOT NULL AS present", [name]).then(result => result.rows[0].present as boolean);

export function renderQueueScenario({ ids, asInstaller, sign, removeV1 }: Deps) {
  const { a, b, blocked, first, second, archived, excluded } = ids;
  let install = "";
  let remove = "";
  const nonRender: string[] = [];
  const hidden: string[] = [];

  async function insertJob(admin: Client, owner: string, projectId: string | null, kind: string, createdAt: string, status = "running", id = randomUUID()) {
    const done = ["succeeded", "failed", "canceled"].includes(status);
    await admin.query(`INSERT INTO dream.jobs(owner_id,id,kind,input_snapshot_json,status,project_id,ref_type,ref_id,provider,
        idempotency_key,created_at,updated_at,finished_at)
      VALUES($1,$2,$3,'{}',$4,$5,'project',$6,'local',$7,$8::timestamptz,$8::timestamptz + interval '2 seconds',
        CASE WHEN $9 THEN $8::timestamptz + interval '3 seconds' END)`,
    [owner, id, kind, status, projectId, projectId ?? randomUUID(), `rq-${id}`, createdAt, done]);
    return id;
  }

  async function installAndSeed(admin: Client) {
    [install, remove] = await Promise.all([sql("0002_render_queue_install.sql"), sql("0002_render_queue_remove.sql")]);
    const apply = () => asInstaller(admin, () => admin.query(install));
    const v1Grants = await jobGrants(admin);
    assert.deepEqual(v1Grants, ["project_id", "status"]);
    const unchanged = async () => {
      assert.equal(await exists(admin, "project_read.render_queue"), false);
      assert.deepEqual(await jobGrants(admin), v1Grants);
    };

    await asInstaller(admin, () => admin.query("COMMENT ON VIEW project_read.project_detail IS NULL"));
    await assert.rejects(apply, /v1 profile missing or changed/);
    await asInstaller(admin, () => admin.query("COMMENT ON VIEW project_read.project_detail IS 'Dream project HTTPS read candidate v1 relation'"));
    await unchanged();
    await asInstaller(admin, () => admin.query("GRANT SELECT (error_message) ON dream.jobs TO authenticated"));
    await assert.rejects(apply, /unexpected job grants/);
    await asInstaller(admin, () => admin.query("REVOKE SELECT (error_message) ON dream.jobs FROM authenticated"));
    await unchanged();
    await admin.query("GRANT USAGE ON SCHEMA project_read_private TO anon");
    await assert.rejects(apply, /private boundary/);
    await admin.query("REVOKE USAGE ON SCHEMA project_read_private FROM anon");
    await unchanged();

    await apply();
    await assert.rejects(apply, /render queue already exists/);
    assert.deepEqual(await jobGrants(admin), ["created_at", "finished_at", "id", "kind", "project_id", "status", "updated_at"]);
    const reach = await admin.query(`SELECT has_schema_privilege('authenticated','dream','USAGE') AS dream,
      has_schema_privilege('authenticated','project_read_private','USAGE') AS private,
      has_schema_privilege('anon','project_read','USAGE') AS anon_profile,
      has_table_privilege('anon','project_read.render_queue','SELECT') AS anon_view,
      has_table_privilege('authenticated','project_read.render_queue','INSERT,UPDATE,DELETE') AS view_write,
      has_column_privilege('authenticated','dream.jobs','owner_id','SELECT') AS owner_column,
      has_column_privilege('authenticated','dream.jobs','error_message','SELECT') AS error_column`);
    assert.deepEqual(reach.rows, [{ dream: false, private: false, anon_profile: false, anon_view: false, view_write: false,
      owner_column: false, error_column: false }]);

    // v1 removal must refuse while v2 depends on it, and roll back completely.
    await assert.rejects(asInstaller(admin, () => admin.query(removeV1)), { code: "2BP01" });
    for (const name of ["project_read.render_queue", "project_read.project_list", "project_read.project_detail"])
      assert.equal(await exists(admin, name), true);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM project_read_private.approved_users")).rows[0].n, 2);

    // Owner a, project first: 53 render jobs (one created-time tie), 3 newer non-render jobs.
    const base = Date.UTC(2026, 1, 1);
    const stamp = (seconds: number) => new Date(base - seconds * 1000).toISOString().replace("Z", "456Z");
    const statuses = ["queued", "running", "succeeded", "failed", "canceled"];
    for (let index = 0; index < 53; index++)
      await insertJob(admin, a, first, index % 3 ? "render" : "render-prepare", stamp(index === 7 ? 18 : index + 10), statuses[index % 5]);
    for (let index = 0; index < 3; index++) nonRender.push(await insertJob(admin, a, first, "analysis", stamp(index)));
    // Newer than every visible render job but excluded: archived project, null project, other owners.
    hidden.push(await insertJob(admin, a, archived, "render", stamp(1)));
    hidden.push(await insertJob(admin, a, archived, "render-prepare", stamp(2)));
    hidden.push(await insertJob(admin, blocked, excluded, "render", stamp(1)));
    try { hidden.push(await insertJob(admin, a, null, "render", stamp(0))); }
    catch (error) { console.log("render queue scenario: null-project job refused by base schema", (error as { code?: string }).code); }
    console.log("Render queue v2 install preconditions, atomic failures, column grants, v1 dependency guard and seed passed");
  }

  async function verify(origin: string, admin: Client, direct: Pool) {
    const request = (path: string, jwt?: string, method = "GET", body?: string) => {
      const headers = new Headers({ "accept-profile": "project_read", "content-profile": "project_read", prefer: "count=exact" });
      if (jwt) headers.set("authorization", `Bearer ${jwt}`);
      if (body) headers.set("content-type", "application/json");
      return fetch(origin + path, { method, headers, body, redirect: "error", signal: AbortSignal.timeout(5000) });
    };
    const queue = async (jwt: string, path = "/render_queue") => {
      const response = await request(path, jwt);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-profile"), "project_read");
      const rows = await response.json();
      return { rows, range: response.headers.get("content-range") };
    };

    // The local loopback read is the reference contract.
    const legacy = async (userId: string) => readAdminRenderQueue({
      resolveAuth: async () => ({ kind: "verified", userId, email: email(userId) }), getPool: () => direct });
    const alice = await legacy(a);
    assert.equal(alice.status, 200);
    const reference = (alice.body as { jobs: { jobId: string; projectId: string; createdAt: string }[] }).jobs;
    assert.equal(reference.length, 50);
    assert(reference.every(job => job.projectId === first));

    const raw = await queue(sign(a));
    assert.equal(raw.range, "0-0/1");
    assert.equal(raw.rows.length, 1);
    assert.deepEqual(Object.keys(raw.rows[0]).sort(), ["approved", "jobs"]);
    assert.equal(raw.rows[0].approved, true);
    assert.deepEqual(raw.rows[0].jobs.map(adminRenderJobFromHttps), reference);
    const order = await admin.query(`SELECT j.id FROM dream.jobs j JOIN dream.projects p ON p.id=j.project_id
      WHERE j.owner_id=$1 AND p.archived_at IS NULL AND j.kind IN ('render-prepare','render')
      ORDER BY j.created_at DESC, j.id DESC LIMIT 50`, [a]);
    assert.deepEqual(raw.rows[0].jobs.map((job: { jobId: string }) => job.jobId), order.rows.map(row => row.id));
    const visible = new Set(raw.rows[0].jobs.map((job: { jobId: string }) => job.jobId));
    for (const id of [...nonRender, ...hidden]) assert.equal(visible.has(id), false);
    for (const path of ["/render_queue?limit=1000", "/render_queue?select=jobs", "/render_queue?offset=0&limit=5"]) {
      const { rows } = await queue(sign(a), path);
      assert(rows.length <= 1 && rows.every((row: { jobs: unknown[] }) => row.jobs.length <= 50));
    }

    const bob = await queue(sign(b));
    assert.equal(bob.rows[0].approved, true);
    assert.deepEqual(bob.rows[0].jobs.map((job: { projectId: string }) => job.projectId), [second]);
    assert.deepEqual(bob.rows[0].jobs.map(adminRenderJobFromHttps), ((await legacy(b)).body as { jobs: unknown[] }).jobs);
    assert.deepEqual((await queue(sign(blocked))).rows, [{ approved: false, jobs: [] }]);

    const anonymous = await request("/render_queue");
    assert.equal(anonymous.status, 401);
    await anonymous.body?.cancel();
    for (const profile of ["dream", "project_read_private"]) {
      const response = await fetch(origin + "/render_queue", { headers: { "accept-profile": profile, authorization: `Bearer ${sign(a)}` } });
      assert.equal(response.status, 406);
      await response.body?.cancel();
    }
    const beforeWrites = (await admin.query("SELECT * FROM dream.jobs ORDER BY id")).rows;
    for (const method of ["POST", "PATCH", "DELETE"]) {
      const response = await request("/render_queue", sign(a), method, method === "DELETE" ? undefined : '{"approved":false}');
      assert(response.status >= 400);
      await response.body?.cancel();
    }
    assert.deepEqual((await admin.query("SELECT * FROM dream.jobs ORDER BY id")).rows, beforeWrites);

    await asInstaller(admin, () => admin.query("DELETE FROM project_read_private.approved_users WHERE id=$1", [a]));
    assert.deepEqual((await queue(sign(a))).rows, [{ approved: false, jobs: [] }]);
    assert.equal((await queue(sign(b))).rows[0].jobs.length, 1);
    await asInstaller(admin, () => admin.query("INSERT INTO project_read_private.approved_users VALUES ($1)", [a]));

    // App service and HTTP adapter against the real PostgREST profile (Auth API answered locally).
    const service = (userId: string) => createProjectHttpsReadRequest({
      project,
      resolveAccess: async () => ({ auth: { kind: "verified", userId, email: email(userId) }, accessToken: sign(userId, `${project.origin}/auth/v1`) }),
      fetcher: async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);
        assert.equal(url.origin, project.origin);
        if (url.pathname === "/auth/v1/user") return Response.json({ id: userId, email: email(userId) });
        assert(url.pathname.startsWith("/rest/v1/"));
        const local = await fetch(origin + url.pathname.slice("/rest/v1".length) + url.search, { ...init, redirect: "error" });
        return new Response(local.body, { status: local.status, headers: local.headers });
      },
    });
    const approved = await service(a).renderQueue();
    assert.equal(approved.status, 200);
    assert(approved.status === 200);
    assert.deepEqual(approved.body.jobs.map(adminRenderJobFromHttps), reference);
    assert.deepEqual((await service(blocked).renderQueue()).body, { approved: false, jobs: [] });
    const env = { DREAM_PROJECT_READ_BACKEND: "supabase-https", VERCEL: "1", NODE_ENV: "production" };
    const http = (userId: string) => serveAdminRenderQueue(new Request("https://dream.example.invalid/api/admin/render-queue"),
      { env, openHttps: () => service(userId) });
    const ok = await http(a);
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), alice.body);
    const empty = await http(blocked);
    assert.equal(empty.status, 403);
    assert.equal((await empty.json()).code, "PROJECT_READ_NOT_APPROVED");
    console.log("Render queue v2 PostgREST owner/archive/kind/bound, legacy payload parity, approval separation, anonymous and writes passed");
  }

  async function removeAndRoundTrip(admin: Client) {
    const withdraw = () => asInstaller(admin, () => admin.query(remove));
    await asInstaller(admin, () => admin.query("COMMENT ON VIEW project_read.render_queue IS NULL"));
    await assert.rejects(withdraw, /version marker missing/);
    assert.equal(await exists(admin, "project_read.render_queue"), true);
    await asInstaller(admin, () => admin.query("COMMENT ON VIEW project_read.render_queue IS 'Dream project HTTPS render queue v2 relation'"));
    await withdraw();
    await assert.rejects(withdraw, /version marker missing/);
    assert.equal(await exists(admin, "project_read.render_queue"), false);
    assert.deepEqual(await jobGrants(admin), ["project_id", "status"]);
    for (const name of ["project_read.project_list", "project_read.project_detail", "project_read_private.approved_users"])
      assert.equal(await exists(admin, name), true);
    assert.equal((await admin.query("SELECT count(*)::int AS n FROM project_read_private.approved_users")).rows[0].n, 2);
    await asInstaller(admin, () => admin.query(install));
    await withdraw();
    assert.deepEqual(await jobGrants(admin), ["project_id", "status"]);
    console.log("Render queue v2 marker-guarded removal, v1 left intact, reinstall round trip passed");
  }

  return { installAndSeed, verify, removeAndRoundTrip };
}
