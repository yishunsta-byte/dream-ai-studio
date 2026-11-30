/* global console, process, URL, Buffer, setTimeout, Response */
// P2-02 A2 real Next production build + TLS PG17: a kept Style DNA test image becomes a shorts scene result candidate.
// Run: node --conditions=react-server --import tsx tests/postgres/style-dna-scene-http.mjs (P102_PG_BIN, D-drive TEMP).
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import sharp from "sharp";
import { v7 } from "uuid";

const shared = new URL("./managed-project-core-http.mjs", import.meta.url);
const source = await readFile(shared, "utf8");
// Seam after the approved topic-shorts plan (production harness at c8cad0cd has no managed-generation stage).
const seam = "await verifyTopicPlan(topicPlan.context,topicPlan.approval,{sceneRead:process.argv.includes(\"--scene-flow\")});";
assert.equal(source.split(seam).length, 2);
const callback = Symbol.for("test.style-dna-scene");
const spawnArgs = '["--import",transport,next,"start"';
assert.equal(source.split(spawnArgs).length, 2);
process.env.STYLE_DNA_SCENE_TEST_TRANSPORT = new URL("./style-dna-scene-transport.mjs", import.meta.url).href;
const hook = registerHooks({
  load(url, context, next) {
    return url === shared.href ? { format: "module", shortCircuit: true, source: source.replace(spawnArgs, spawnArgs.replace("transport,", "transport,\"--import\",process.env.STYLE_DNA_SCENE_TEST_TRANSPORT,")).replace(seam, seam + `
      await globalThis[Symbol.for("test.style-dna-scene")](topicPlan.context, topicPlan.approval);`) } : next(url, context);
  },
});
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const out = (stage, value) => console.log(JSON.stringify({ stage, ...value }));

export async function verifyStyleDnaScene(context, approval) {
  const { admin, rootPath, projectRef, cert, startProfile, body, users, connect } = context;
  const install = async (file, group, target = projectRef) => {
    const sql = await readFile(new URL("lib/db/postgres/" + file, rootPath), "utf8");
    await admin.query("SET ROLE p102_migrate");
    try {
      if (group) await admin.query("SELECT set_config($1,$2,false),set_config($3,'postgres',false)",
        ["dream." + group + ".install_ref", target, "dream." + group + ".install_database"]);
      assert.equal((await admin.query(sql)).at(-1).command, "COMMIT", file);
    } catch (error) { await admin.query("ROLLBACK"); throw error; }
    finally { await admin.query("RESET ROLE"); }
  };
  const sceneSql = "style-dna-scene/0001_install.sql", sceneRollback = "style-dna-scene/rollback_0001.sql";
  const a1Sql = "style-dna/0006_provider_originals.sql", a1Rollback = "style-dna/rollback_0006_provider_originals.sql";
  const truth = async sql => (await admin.query("SELECT (" + sql + ") AS v")).rows[0].v;
  const a2Objects = () => truth(`(to_regnamespace('style_dna_scene') IS NOT NULL)::int + (to_regrole('dream_style_dna_scene_app') IS NOT NULL)::int
    + (to_regrole('dream_style_dna_scene_writer') IS NOT NULL)::int`);
  const gpt0005 = () => truth(`EXISTS (SELECT FROM pg_constraint WHERE conrelid='dream_style_dna.requests'::regclass
    AND conname='style_dna_generation_model_bound' AND pg_get_constraintdef(oid) LIKE '%gpt-image-2.6%')`);
  // A2 before a prerequisite: the designed code, nothing created (missing tables are never read by name).
  const tooEarly = async () => {
    await assert.rejects(install(sceneSql, "style_dna_scene"), { message: "STYLE_DNA_SCENE_INSTALL_TARGET" });
    assert.equal(await a2Objects(), 0);
  };
  const guards = { tooEarly: [] };
  for (const file of ["style-dna/0001_install.sql", "style-dna/0002_library_delete.sql", "style-dna/0003_generation_recovery.sql",
    "style-dna/0004_generation_request_model.sql", "style-dna/0005_gpt_image_request_model.sql"]) await install(file);
  await tooEarly(); guards.tooEarly.push("before A1 0006");
  await install(a1Sql);
  await tooEarly(); guards.tooEarly.push("before managed-scene-result");
  for (const file of ["managed-scene-result/0001_install.sql", "managed-scene-result/0002_transaction.sql", "managed-scene-result/0003_topic_shorts.sql"]) {
    await install(file, "scene_result");
  }
  await assert.rejects(install(sceneSql, "style_dna_scene", "invalid"), { message: "STYLE_DNA_SCENE_INSTALL_TARGET" });
  assert.equal(await a2Objects(), 0);
  await assert.rejects(install(sceneRollback), { message: "STYLE_DNA_SCENE_ROLLBACK_TARGET" });
  await install(sceneSql, "style_dna_scene");
  await assert.rejects(install(sceneSql, "style_dna_scene"), { message: "STYLE_DNA_SCENE_INSTALL_TARGET" });
  // A1 rollback while A2 exists (no kept image yet): refused, both packages and the 0005 check stay.
  await assert.rejects(install(a1Rollback), { message: "STYLE_DNA_ORIGINALS_IN_USE" });
  assert.deepEqual([await truth("to_regclass('dream_style_dna.originals') IS NOT NULL"), await a2Objects(), await gpt0005()], [true, 3, true]);
  // Empty rollback in release order A2 -> A1, then reinstall A1 -> A2.
  await install(sceneRollback);
  await install(a1Rollback);
  assert.deepEqual([await truth("to_regclass('dream_style_dna.originals') IS NULL"), await a2Objects(), await gpt0005()], [true, 0, true]);
  await install(a1Sql);
  await install(sceneSql, "style_dna_scene");
  // Overlap, on two sessions. Each file runs up to (not including) its COMMIT, the other starts and waits on the lock.
  const database = (await admin.query("SELECT current_database() AS d")).rows[0].d;
  const other = await connect("p102_root", undefined, undefined, database), watch = await connect("p102_root", undefined, undefined, database);
  const open = async (client, file, group) => {
    const sql = (await readFile(new URL("lib/db/postgres/" + file, rootPath), "utf8")).replaceAll("\r\n", "\n");
    assert.equal(sql.trimEnd().endsWith("COMMIT;"), true, file);
    await client.query("SET ROLE p102_migrate");
    if (group) await client.query("SELECT set_config($1,$2,false),set_config($3,'postgres',false)",
      ["dream." + group + ".install_ref", projectRef, "dream." + group + ".install_database"]);
    await client.query(sql.trimEnd().slice(0, -"COMMIT;".length));
  };
  const finish = async (client, verb) => { await client.query(verb); await client.query("RESET ROLE"); };
  const settle = async (client, promise) => {
    try { await promise; return "ok"; } catch (error) { await client.query("ROLLBACK").catch(() => {}); return error.message; }
    finally { await client.query("RESET ROLE").catch(() => {}); }
  };
  // Watched from a third session (the two others are inside their open transactions): a lock request on the table not granted.
  const waiting = async table => {
    for (let i = 0; i < 100; i++) {
      if ((await watch.query("SELECT EXISTS (SELECT FROM pg_locks WHERE NOT granted AND locktype='relation' AND relation=$1) AS v", [table])).rows[0].v) return true;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    return false;
  };
  try {
    // (a) A1 rollback holds the table (A2 gone first) while A2's install starts: the install waits, then TARGET, nothing made.
    await install(sceneRollback);
    const table = (await admin.query("SELECT 'dream_style_dna.originals'::regclass::oid AS o")).rows[0].o;
    await open(admin, a1Rollback);
    const lateInstall = settle(other, open(other, sceneSql, "style_dna_scene").then(() => other.query("COMMIT")));
    assert.equal(await waiting(table), true, "install waits for the rollback's lock");
    await finish(admin, "COMMIT");
    const installAfterRollback = await lateInstall;
    assert.deepEqual([installAfterRollback, await a2Objects(), await truth("to_regclass('dream_style_dna.originals') IS NULL")],
      ["STYLE_DNA_SCENE_INSTALL_TARGET", 0, true]);
    await install(a1Sql);
    const table2 = (await admin.query("SELECT 'dream_style_dna.originals'::regclass::oid AS o")).rows[0].o;
    // (b) A2's install holds its lock (not committed) while the A1 rollback starts: the rollback waits, then IN_USE.
    await open(admin, sceneSql, "style_dna_scene");
    const lateRollback = settle(other, open(other, a1Rollback).then(() => other.query("COMMIT")));
    assert.equal(await waiting(table2), true, "rollback waits for the install's lock");
    await finish(admin, "COMMIT");
    const rollbackAfterInstall = await lateRollback;
    assert.deepEqual([rollbackAfterInstall, await a2Objects(), await truth("to_regclass('dream_style_dna.originals') IS NOT NULL"), await gpt0005()],
      ["STYLE_DNA_ORIGINALS_IN_USE", 3, true, true]);
    guards.overlap = { a1RollbackFirst: installAfterRollback, a2InstallFirst: rollbackAfterInstall };
  } finally { await other.end(); await watch.end(); }
  guards.a1RollbackWithA2 = "STYLE_DNA_ORIGINALS_IN_USE";
  guards.emptyRollbackOrder = "A2 -> A1, reinstall A1 -> A2";
  const registerAcl = (await admin.query(`SELECT array_agg(x.grantee::regrole::text ORDER BY 1) AS who FROM pg_proc f, aclexplode(f.proacl) x
    WHERE f.oid='dream_scene_result.register(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid)'::regprocedure`)).rows[0].who;
  assert.deepEqual([...registerAcl].sort(), ["dream_scene_result_app", "dream_scene_result_writer"]);

  // Synthetic private bucket (the managed-generation bucket, key and storage policy are reused).
  const token = randomBytes(32).toString("hex"), bucket = "generation-private", policyId = "p102-generated-video";
  const files = new Map();
  let writes = 0, failFinalRead = 0, holdIncoming = null, failDelete = 0;
  const server = createServer(async (request, response) => {
    try {
      if (request.headers.authorization !== "Bearer " + token || request.headers.apikey !== token) return response.writeHead(403).end();
      if (request.url === "/storage/v1/bucket/" + bucket) {
        return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: bucket, public: false }));
      }
      const prefix = "/storage/v1/object/" + bucket + "/", readPrefix = "/storage/v1/object/authenticated/" + bucket + "/";
      if (request.method === "POST" && request.url?.startsWith(prefix)) {
        assert.equal(request.headers["x-upsert"], "false");
        const key = decodeURIComponent(request.url.slice(prefix.length));
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        // A held staging write lands only when the test releases it (a slow write that arrives after another request's cleanup).
        if (holdIncoming && key.includes("/incoming/")) { const held = holdIncoming; holdIncoming = null; held.arrived(); await held.gate; }
        if (files.has(key)) return response.writeHead(409).end();
        writes++;
        files.set(key, { bytes: Buffer.concat(chunks), type: request.headers["content-type"] });
        return response.writeHead(201).end();
      }
      if (request.method === "GET" && request.url?.startsWith(readPrefix)) {
        const key = decodeURIComponent(request.url.slice(readPrefix.length));
        if (failFinalRead > 0 && key.includes("/assets/")) { failFinalRead--; return response.writeHead(503).end(); }
        const found = files.get(key);
        return found ? response.writeHead(200, { "content-type": found.type }).end(found.bytes) : response.writeHead(404).end();
      }
      if (request.method === "DELETE" && request.url?.startsWith(prefix)) {
        const key = decodeURIComponent(request.url.slice(prefix.length));
        assert(key.includes("/incoming/"), "cleanup must only address staging");
        if (failDelete > 0) { failDelete--; return response.writeHead(503).end(); }
        return response.writeHead(files.delete(key) ? 200 : 404).end();
      }
      response.writeHead(404).end();
    } catch { response.writeHead(500).end(); }
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const storageOrigin = "http://127.0.0.1:" + server.address().port;
  try {
    await admin.query("INSERT INTO dream.storage_policy_versions VALUES($1,1,$2,now()) ON CONFLICT DO NOTHING", [policyId, "d".repeat(64)]);
    await admin.query("INSERT INTO dream.storage_policies VALUES($1,1,$2,0,now()) ON CONFLICT DO NOTHING", [policyId, "d".repeat(64)]);

    // Approved, open shorts projects (fixture plans) and their scenes.
    const projects = (await admin.query(`SELECT p.id,p.owner_id,p.menu_id,p.content_revision FROM dream.projects p
      JOIN dream.stage_states st ON (st.owner_id,st.project_id,st.stage)=(p.owner_id,p.id,'produce')
      WHERE p.menu_id IN ('shopping-shorts','topic-shorts') AND p.approved_plan_id IS NOT NULL AND p.archived_at IS NULL
        AND st.status IN ('todo','in_progress') AND p.owner_id=ANY($1::uuid[]) ORDER BY p.created_at,p.id`, [users.slice(0, 2).map(u => u.id)])).rows;
    const target = projects.find(p => p.owner_id === users[0].id);
    assert(target, "expected an approved open shorts project for the first account");
    const scenes = (await admin.query("SELECT id FROM dream.scenes WHERE project_id=$1 AND archived_at IS NULL ORDER BY position", [target.id])).rows.map(r => r.id);
    assert(scenes.length >= 3, "expected three scenes");
    const owner = target.owner_id, actor = users.findIndex(u => u.id === owner), stranger = actor === 0 ? 1 : 0;
    const revision = Number(target.content_revision);

    // A Style DNA record with three kept tests (PNG, JPEG, WebP) and one older test without a kept image.
    const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#305080" } }).png().toBuffer();
    const jpeg = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#806030" } }).jpeg().toBuffer();
    const webp = await sharp({ create: { width: 32, height: 24, channels: 3, background: "#308060" } }).webp().toBuffer();
    const preview = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#305080" } }).webp().toBuffer();
    const recordId = v7(), media = bytes => ({ mime: "image/webp", width: 64, height: 48, sha256: sha(bytes), palette: [], href: "/x" });
    const lateBytes = await sharp({ create: { width: 20, height: 30, channels: 3, background: "#603080" } }).png().toBuffer();
    const twinBytes = await sharp({ create: { width: 26, height: 14, channels: 3, background: "#902040" } }).png().toBuffer();
    const slowBytes = await sharp({ create: { width: 24, height: 18, channels: 3, background: "#208090" } }).png().toBuffer();
    const tests = [["png", png, "image/png", 64, 48], ["jpeg", jpeg, "image/jpeg", 40, 40], ["webp", webp, "image/webp", 32, 24],
      ["late", lateBytes, "image/png", 20, 30], ["slow", slowBytes, "image/png", 24, 18], ["twin", twinBytes, "image/png", 26, 14], ["legacy"]]
      .map(([name, bytes, mime, width, height]) => ({ name, id: v7(), bytes, mime, width, height }));
    const document = { id: recordId, title: "A2 합성 기록", revision: 2, mode: "replicate", createdAt: "2026-11-28T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z", original: media(preview),
      options: { mode: "replicate", guidance: "", mutationLevel: 30, includeImageTag: false, targetModel: "seedream-5.5" },
      result: { schemaVersion: 1, status: "ready", media: "image", proposals: [] },
      semantic: { status: "partial", provider: "gemini", findings: [], prompts: { en: "A warm alley." } },
      revisions: [{ revision: 2, prompts: { en: "A warm alley." }, createdAt: "2026-11-28T00:00:00.000Z" }],
      tests: tests.map(t => ({ id: t.id, revision: 2, model: "seedream-5.5", original: media(preview), image: media(preview), createdAt: "2026-11-28T00:00:01.000Z",
        ...(t.bytes && { providerImage: { mime: t.mime, sha256: sha(t.bytes), width: t.width, height: t.height, byteLength: t.bytes.length } }) })) };
    await admin.query("INSERT INTO dream_style_dna.records(owner_id,id,revision,document) VALUES($1,$2,2,$3)", [owner, recordId, document]);
    await admin.query("INSERT INTO dream_style_dna.media(owner_id,record_id,id,image) VALUES($1,$2,$2,$3)", [owner, recordId, preview]);
    for (const t of tests) {
      await admin.query("INSERT INTO dream_style_dna.media(owner_id,record_id,id,image) VALUES($1,$2,$3,$4)", [owner, recordId, t.id, preview]);
      if (t.bytes) await admin.query(`INSERT INTO dream_style_dna.originals(owner_id,record_id,test_id,mime,sha256,width,height,image)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [owner, recordId, t.id, t.mime, sha(t.bytes), t.width, t.height, t.bytes]);
    }
    const byName = Object.fromEntries(tests.map(t => [t.name, t]));

    const profile = { ...approval.env }, secrets = {};
    for (const [role, prefix] of [["dream_scene_result_app", "DREAM_SCENE_RESULT"], ["dream_style_dna_app", "DREAM_STYLE_DNA"],
      ["dream_style_dna_scene_app", "DREAM_STYLE_DNA_SCENE"]]) {
      const secret = randomBytes(25).toString("hex");
      await admin.query("ALTER ROLE " + role + " LOGIN PASSWORD '" + secret + "'");
      secrets[role] = secret;
      const dsn = new URL(approval.env.DREAM_PROJECT_PLAN_DB_URL);
      dsn.username = role;
      dsn.password = secret;
      profile[prefix + "_DB_URL"] = dsn.href;
      profile[prefix + "_DB_CA"] = cert;
    }
    Object.assign(profile, { DREAM_SCENE_RESULT_BACKEND: "supabase-postgres", DREAM_STYLE_DNA_SCENE_BACKEND: "loopback-pg17",
      DREAM_STYLE_DNA_SCENE_LOOPBACK_REHEARSAL: "1", STYLE_DNA_SCENE_TEST_STORAGE_ORIGIN: storageOrigin, DREAM_STYLE_DNA_SCENE_LOOPBACK_URL: storageOrigin,
      DREAM_GENERATION_PRIVATE_BUCKET: bucket, DREAM_GENERATION_STORAGE_KEY: token, DREAM_GENERATION_STORAGE_POLICY: policyId });

    const path = test => "/api/admin/style-dna/" + recordId + "/tests/" + test + "/scene-candidate";
    const input = (sceneId, extra = {}) => ({ requestId: v7(), authorized: true, projectId: target.id, projectRevision: revision, sceneId, ...extra });
    const versions = async () => Number((await admin.query("SELECT count(*) FROM dream.scene_versions WHERE scene_id=ANY($1::uuid[])", [scenes])).rows[0].count);
    const journal = async request => (await admin.query("SELECT state,refused_code FROM style_dna_scene.candidates WHERE request_id=$1", [request])).rows[0];
    const evidence = {};
    await startProfile(profile, async call => {
      const post = (test, value, who = actor) => call(path(test), { actor: who, input: value });
      // Routing through the existing function keeps both public URLs and their method/auth behavior.
      assert.equal((await call(path(byName.png.id), { actor })).status, 405);
      await body(post(byName.png.id, input(scenes[0]), null), 401);
      assert.deepEqual(await body(call("/api/admin/style-dna/" + recordId + "/refine", { actor, input: {} }), 400), { code: "invalid_input" });
      await body(call(path(v7()) + "?sceneCandidateTestId=" + byName.png.id, { actor, input: input(scenes[0]) }), 404);
      // Refused before any write: bad body, unknown test, a test without a kept image, another account's record.
      await body(post(byName.png.id, { ...input(scenes[0]), extra: 1 }), 400);
      await body(post(v7(), input(scenes[0])), 404);
      assert.deepEqual(await body(post(byName.legacy.id, input(scenes[0])), 409), { code: "original_missing" });
      await body(post(byName.png.id, input(scenes[0]), stranger), 404);
      assert.deepEqual([writes, (await admin.query("SELECT count(*)::int AS n FROM style_dna_scene.candidates")).rows[0].n], [0, 0]);

      // Created, then the same request id replays; a different binding of that id is a conflict.
      const first = input(scenes[0]);
      const created = await body(post(byName.png.id, first), 201);
      assert.deepEqual(Object.keys(created).sort(), ["assetId", "outcome", "projectId", "recordId", "requestId", "sceneId", "testId", "version", "versionId"]);
      assert.deepEqual([created.outcome, created.recordId, created.testId, created.projectId, created.sceneId], ["created", recordId, byName.png.id, target.id, scenes[0]]);
      const asset = (await admin.query(`SELECT a.kind,a.mime,a.sha256,a.size_bytes,a.width,a.height,a.origin,a.file_path,s.status,o.lifecycle
        FROM dream.assets a JOIN dream.asset_receipt_state s ON (s.owner_id,s.asset_id)=(a.owner_id,a.id)
        JOIN dream.storage_objects o ON (o.owner_id,o.registered_asset_id)=(a.owner_id,a.id) WHERE a.id=$1`, [created.assetId])).rows[0];
      assert.deepEqual([asset.kind, asset.mime, asset.sha256, Number(asset.size_bytes), Number(asset.width), Number(asset.height), asset.origin, asset.status, asset.lifecycle],
        ["image", "image/png", sha(png), png.length, 64, 48, "generated", "ready", "registered"]);
      assert(files.get(asset.file_path).bytes.equals(png), "final object is the kept provider image byte for byte");
      assert.equal([...files.keys()].filter(key => key.includes("/incoming/")).length, 0, "staging copy removed");
      const version = (await admin.query("SELECT scene_id,result_asset_id,status FROM dream.scene_versions WHERE id=$1", [created.versionId])).rows[0];
      assert.deepEqual([version.scene_id, version.result_asset_id, version.status], [scenes[0], created.assetId, "succeeded"]);
      assert(!JSON.stringify(created).includes(asset.file_path));
      const replay = await body(post(byName.png.id, first), 200);
      assert.deepEqual(replay, { ...created, outcome: "replayed" });
      assert.deepEqual(await body(post(byName.png.id, { ...first, sceneId: scenes[1] }), 409), { code: "request_conflict" });
      assert.deepEqual(await body(post(byName.jpeg.id, first), 409), { code: "request_conflict" });
      // A new request id for the same test and scene gets the registered version back (no new version, no new bytes).
      const before = [await versions(), writes];
      const existing = await body(post(byName.png.id, input(scenes[0])), 200);
      assert.deepEqual([existing.outcome, existing.versionId, existing.assetId, await versions(), writes], ["existing", created.versionId, created.assetId, ...before]);
      // A new request id for that registered scene is checked against its own destination first (register's order): an unknown
      // project or a project the scene is not in is 404, another revision than the current one is 409; each refusal is kept for
      // that id. Nothing is written and the registered version is never handed out for a wrong destination.
      const missingProject = input(scenes[0], { projectId: v7() });
      assert.deepEqual(await body(post(byName.png.id, missingProject), 404), { code: "not_found" });
      assert.deepEqual(await body(post(byName.png.id, missingProject), 404), { code: "not_found" });
      assert.deepEqual(await journal(missingProject.requestId), { state: "refused", refused_code: "NOT_FOUND" });
      const elsewhere = projects.find(p => p.owner_id === owner && p.id !== target.id);
      if (elsewhere) {
        assert.deepEqual(await body(post(byName.png.id, input(scenes[0], { projectId: elsewhere.id, projectRevision: Number(elsewhere.content_revision) })), 404),
          { code: "not_found" });
      }
      const staleExisting = input(scenes[0], { projectRevision: revision + 1 });
      assert.deepEqual(await body(post(byName.png.id, staleExisting), 409), { code: "stale_project_revision" });
      assert.deepEqual(await body(post(byName.png.id, staleExisting), 409), { code: "stale_project_revision" });
      assert.deepEqual(await journal(staleExisting.requestId), { state: "refused", refused_code: "CONFLICT" });
      if (revision > 1) assert.deepEqual(await body(post(byName.png.id, input(scenes[0], { projectRevision: revision - 1 })), 409), { code: "stale_project_revision" });
      const valid = await body(post(byName.png.id, input(scenes[0])), 200);
      assert.deepEqual([valid.outcome, valid.versionId, valid.projectId, await versions(), writes], ["existing", created.versionId, target.id, ...before]);
      // The project boundary is managed-scene-result 0003's (own, shorts, not archived): once the project is archived a new id
      // for its registered, still live scene is 404 and replays 404; the completed original id still replays its version.
      await admin.query("UPDATE dream.projects SET archived_at=now() WHERE id=$1", [target.id]);
      const archived = input(scenes[0]);
      try {
        assert.deepEqual(await body(post(byName.png.id, archived), 404), { code: "not_found" });
        assert.deepEqual(await body(post(byName.png.id, archived), 404), { code: "not_found" });
        assert.deepEqual(await journal(archived.requestId), { state: "refused", refused_code: "NOT_FOUND" });
        assert.deepEqual(await body(post(byName.png.id, first), 200), { ...created, outcome: "replayed" });
      } finally { await admin.query("UPDATE dream.projects SET archived_at=NULL WHERE id=$1", [target.id]); }
      assert.deepEqual([await versions(), writes], before);
      evidence.existingDestination = { archivedProject: "404 replayed, original id 200 replayed", unknownProject: 404, otherProject: elsewhere ? 404 : "no second project", staleRevision: 409,
        refusalReplayed: true, validDuplicate: 200, writes: 0 };
      // Same test, another scene: the same asset is registered again (no upload).
      const other = await body(post(byName.png.id, input(scenes[1])), 201);
      assert.deepEqual([other.assetId === created.assetId, await versions(), writes], [true, before[0] + 1, before[1]]);
      evidence.created = { status: 201, replay: 200, conflict: 409, existing: 200, otherSceneSameAsset: true, bytesIdentical: true, stagingRemoved: true };

      // Stale project revision: register's CONFLICT, kept and replayed for that id; the claim is released.
      const stale = input(scenes[2], { projectRevision: revision + 1 });
      assert.deepEqual(await body(post(byName.jpeg.id, stale), 409), { code: "stale_project_revision" });
      assert.deepEqual(await body(post(byName.jpeg.id, stale), 409), { code: "stale_project_revision" });
      assert.deepEqual(await journal(stale.requestId), { state: "refused", refused_code: "CONFLICT" });

      // Between the steps (final read-back fails): 503, the request stays open; another id is told which id is open;
      // the same id then finishes with the same asset.
      failFinalRead = 1;
      const broken = input(scenes[2]);
      assert.deepEqual(await body(post(byName.webp.id, broken), 503), { code: "storage_unavailable" });
      assert.deepEqual(await journal(broken.requestId), { state: "pending", refused_code: null });
      assert.deepEqual(await body(post(byName.webp.id, input(scenes[2])), 409), { code: "in_progress", requestId: broken.requestId });
      const resumed = await body(post(byName.webp.id, broken), 201);
      assert.equal(resumed.outcome, "created");
      const webpAssets = (await admin.query("SELECT count(*)::int AS n FROM style_dna_scene.assets WHERE test_id=$1", [byName.webp.id])).rows[0].n;
      assert.deepEqual([webpAssets, resumed.assetId === (await admin.query("SELECT asset_id FROM style_dna_scene.assets WHERE test_id=$1", [byName.webp.id])).rows[0].asset_id], [1, true]);

      // After the asset is closed but before register (register unavailable): 503, then the same id finishes.
      await admin.query("REVOKE EXECUTE ON FUNCTION dream_scene_result.register(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid) FROM dream_scene_result_app");
      const late = input(scenes[2]);
      const lateBefore = await versions();
      assert.deepEqual(await body(post(byName.late.id, late), 503), { code: "storage_unavailable" });
      const lateAsset = (await admin.query("SELECT committed_at IS NOT NULL AS closed FROM style_dna_scene.assets WHERE test_id=$1", [byName.late.id])).rows[0];
      assert.deepEqual([lateAsset.closed, await versions()], [true, lateBefore]);
      await admin.query("GRANT EXECUTE ON FUNCTION dream_scene_result.register(uuid,uuid,uuid,uuid,text,bigint,uuid,uuid) TO dream_scene_result_app");
      const writesBefore = writes;
      const lateDone = await body(post(byName.late.id, late), 201);
      assert.deepEqual([lateDone.outcome, writes, await versions()], ["created", writesBefore, lateBefore + 1]);

      // Concurrent: two new ids for one test and scene produce one version; the same id twice answers one version.
      const raceTest = byName.jpeg.id, raceScene = scenes[0];
      const raced = await Promise.all([post(raceTest, input(raceScene)), post(raceTest, input(raceScene))].map(async r => {
        const res = await r; return { status: res.status, body: await res.json() };
      }));
      const winners = raced.filter(r => r.status === 201);
      assert.equal(winners.length, 1, JSON.stringify(raced));
      const loser = raced.find(r => r.status !== 201);
      assert(loser.status === 200 && loser.body.outcome === "existing" || loser.status === 409 && loser.body.code === "in_progress", JSON.stringify(loser));
      const same = input(scenes[1]);
      const twins = await Promise.all([post(byName.webp.id, same), post(byName.webp.id, same)].map(async r => { const res = await r; return { status: res.status, body: await res.json() }; }));
      assert.equal(new Set(twins.filter(t => t.body.versionId).map(t => t.body.versionId)).size, 1, JSON.stringify(twins));
      assert(twins.every(t => [200, 201].includes(t.status) || (t.status === 409 && t.body.code === "in_progress")), JSON.stringify(twins));
      // Two scenes, one new image: B's staging write is held until A has uploaded, closed and cleaned the asset; when B's write
      // lands the staging key exists again, B's recorded write puts it back on the cleanup list and B removes it. Both register,
      // one asset, and the bucket and the cleanup ledger agree at the end (no staging key, nothing pending).
      let arrived; const held = { arrived: () => arrived(), gate: undefined }, wait = new Promise(resolve => { arrived = resolve; });
      let release; held.gate = new Promise(resolve => { release = resolve; });
      holdIncoming = held;
      const slowB = post(byName.slow.id, input(scenes[1]));
      await wait;
      const slowA = await body(post(byName.slow.id, input(scenes[2])), 201);
      const slowKey = (await admin.query("SELECT incoming_key,staging_removed_at FROM style_dna_scene.assets WHERE test_id=$1", [byName.slow.id])).rows[0];
      assert(slowKey.staging_removed_at && !files.has(slowKey.incoming_key), "A cleaned the staging key first");
      release();
      const slowBDone = await body(slowB, 201);
      assert.equal(slowBDone.assetId, slowA.assetId);
      const ledger = (await admin.query(`SELECT a.staging_removed_at >= ALL(SELECT coalesce(c.staged_at,'-infinity') FROM style_dna_scene.candidates c WHERE c.asset_id=a.asset_id) AS closed,
        (SELECT count(*)::int FROM style_dna_scene.candidates c WHERE c.asset_id=a.asset_id AND c.staged_at IS NOT NULL) AS staged,
        (SELECT status FROM dream.storage_outbox o WHERE (o.owner_id,o.id)=(a.owner_id,a.reconcile_id)) AS notice
        FROM style_dna_scene.assets a WHERE a.test_id=$1`, [byName.slow.id])).rows[0];
      assert.deepEqual([files.has(slowKey.incoming_key), ledger.closed, ledger.staged, ledger.notice], [false, true, 2, "done"]);
      assert.equal([...files.keys()].filter(key => key.includes("/incoming/")).length, 0, "no staging key left in the bucket");
      // The same request id twice: copy 2's staging write is held until copy 1 finished (201) and cleaned. When the write lands
      // the key exists again; copy 2 records it, its commit finds the request already registered (503) and it cleans the key.
      // The same id then replays the one version; bucket staging 0, ledger and notice closed, the final bytes unchanged.
      let twinArrived; const twinHeld = { arrived: () => twinArrived(), gate: undefined }, twinWait = new Promise(resolve => { twinArrived = resolve; });
      let twinRelease; twinHeld.gate = new Promise(resolve => { twinRelease = resolve; });
      const twin = input(scenes[0]), twinVersions = await versions();
      holdIncoming = twinHeld;
      const twinLate = post(byName.twin.id, twin);
      await twinWait;
      const twinFirst = await body(post(byName.twin.id, twin), 201);
      const twinKey = (await admin.query("SELECT incoming_key,object_key FROM style_dna_scene.assets WHERE test_id=$1", [byName.twin.id])).rows[0];
      assert.equal(files.has(twinKey.incoming_key), false, "copy 1 cleaned the staging key");
      failDelete = 1;
      twinRelease();
      assert.deepEqual(await body(twinLate, 503), { code: "storage_unavailable" });
      // Copy 2's own cleanup failed: the late key is still there and the ledger keeps it on the list (recorded after removal).
      const reopened = (await admin.query(`SELECT EXISTS(SELECT FROM style_dna_scene.candidates c WHERE c.asset_id=a.asset_id AND c.staged_at>a.staging_removed_at) AS open
        FROM style_dna_scene.assets a WHERE a.test_id=$1`, [byName.twin.id])).rows[0].open;
      assert.deepEqual([files.has(twinKey.incoming_key), reopened, failDelete], [true, true, 0]);
      // Replaying the completed id cleans it.
      assert.deepEqual(await body(post(byName.twin.id, twin), 200), { ...twinFirst, outcome: "replayed" });
      const twinLedger = (await admin.query(`SELECT a.staging_removed_at >= ALL(SELECT coalesce(c.staged_at,'-infinity') FROM style_dna_scene.candidates c WHERE c.asset_id=a.asset_id) AS closed,
        (SELECT status FROM dream.storage_outbox o WHERE (o.owner_id,o.id)=(a.owner_id,a.reconcile_id)) AS notice
        FROM style_dna_scene.assets a WHERE a.test_id=$1`, [byName.twin.id])).rows[0];
      assert.deepEqual([files.has(twinKey.incoming_key), twinLedger.closed, twinLedger.notice, await versions()], [false, true, "done", twinVersions + 1]);
      assert(files.get(twinKey.object_key).bytes.equals(twinBytes), "final object keeps the kept provider bytes");
      evidence.sameIdLateStaging = { first: 201, late: 503, lateKeyRecorded: true, replay: "200 + cleaned", bucketStaging: 0, ledgerClosed: true, notice: "done", versions: 1, bytesKept: true };
      evidence.concurrentStaging = { both: [201, 201], oneAsset: true, lateWriteRecleaned: true, bucketStaging: 0, ledgerClosed: true };
      evidence.retry = { staleRevision: "409 replayed", betweenUpload: "503 → in_progress for other id → 201 same id", afterCommit: "503 → 201 same id, no upload",
        race: raced.map(r => r.status), sameIdRace: twins.map(t => t.status) };

      // P2-02 A1 GPT Image: a new result goes through the real GPT adapter (synthetic transport, no provider) and the real
      // Style DNA store as its login, with the kept PNG; it then registers. A GPT result saved without it (as before this
      // change) is still 409 original_missing.
      {
        const { createGptImageAdapter, gptImageEstimate, gptImageModelId, gptImageOutput } = await import("../../lib/reference-analysis/style-dna-gpt-image-provider.ts");
        const { createStyleDnaStore } = await import("../../lib/reference-analysis/style-dna-store.ts");
        const gptPng = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: "#4a7b6e" } }).png().toBuffer();
        let providerCalls = 0;
        const send = async () => {
          providerCalls++;
          return new Response(JSON.stringify({ created: 1, data: [{ b64_json: gptPng.toString("base64") }],
            usage: { input_tokens: 50, input_tokens_details: { text_tokens: 40, image_tokens: 10 }, output_tokens: 823, total_tokens: 873 } }),
          { status: 200, headers: { "content-type": "application/json" } });
        };
        const store = createStyleDnaStore({ connect: async () => {
          const client = await connect("dream_style_dna_app", secrets.dream_style_dna_app);
          client.release = () => { void client.end(); };
          return client;
        } });
        const save = async keep => {
          const generated = await createGptImageAdapter(send).generate({ apiKey: "sk-fixture-not-a-key", prompt: "A warm alley." });
          const requestId = v7(), testId = v7();
          assert.equal(await store.reserve(owner, requestId, sha(requestId), recordId, "gpt-image-2.6"), undefined);
          const test = { id: testId, revision: 2, model: "gpt-image-2.6", createdAt: new Date().toISOString(), original: media(preview),
            image: media(generated.image.bytes), generation: { provider: "openai", modelId: gptImageModelId, size: gptImageOutput.size,
              png: generated.png, usage: generated.usage, estimate: { ...gptImageEstimate(), referenceCount: 0 },
              ...(generated.actualCostMicros !== undefined && { actualCostMicros: generated.actualCostMicros }), billing: "unconfirmed" } };
          const outcome = await store.finish(owner, requestId,
            { kind: "test", recordId, test, image: generated.image.bytes, ...(keep && { source: generated.source }) }, recordId);
          assert.equal(outcome.status, 201);
          return { requestId, testId, saved: outcome.body.test };
        };
        const fresh = await save(true), legacy = await save(false);
        assert.deepEqual(fresh.saved.providerImage, { mime: "image/png", sha256: sha(gptPng), width: 1024, height: 1024, byteLength: gptPng.length });
        assert.equal(legacy.saved.providerImage, undefined);
        const keptRows = async () => (await admin.query("SELECT test_id,sha256,image FROM dream_style_dna.originals WHERE test_id=ANY($1::uuid[])",
          [[fresh.testId, legacy.testId]])).rows.map(row => [row.test_id, row.sha256, Buffer.compare(row.image, gptPng)]);
        assert.deepEqual(await keptRows(), [[fresh.testId, sha(gptPng), 0]]);
        // The same request id replays the saved answer: no second save, still one kept row, no extra provider call.
        const replayed = await store.reserve(owner, fresh.requestId, sha(fresh.requestId), recordId, "gpt-image-2.6");
        assert.deepEqual(replayed?.body?.test?.providerImage, fresh.saved.providerImage);
        assert.deepEqual([await keptRows(), providerCalls], [[[fresh.testId, sha(gptPng), 0]], 2]);
        const gptBefore = await versions();
        assert.deepEqual(await body(post(legacy.testId, input(scenes[0])), 409), { code: "original_missing" });
        assert.equal(await versions(), gptBefore);
        const gptRequest = input(scenes[0]);
        const gptCreated = await body(post(fresh.testId, gptRequest), 201);
        const gptAsset = (await admin.query("SELECT mime,sha256,size_bytes,width,height,file_path FROM dream.assets WHERE id=$1", [gptCreated.assetId])).rows[0];
        assert.deepEqual([gptCreated.outcome, gptAsset.mime, gptAsset.sha256, Number(gptAsset.size_bytes), Number(gptAsset.width), Number(gptAsset.height)],
          ["created", "image/png", sha(gptPng), gptPng.length, 1024, 1024]);
        assert(files.get(gptAsset.file_path).bytes.equals(gptPng), "registered GPT asset is the provider PNG byte for byte");
        assert.deepEqual(await body(post(fresh.testId, gptRequest), 200), { ...gptCreated, outcome: "replayed" });
        assert.equal(await versions(), gptBefore + 1);
        evidence.gptImage = { keptSha256: sha(gptPng), keptRows: 1, sameIdReplayRows: 1, providerCalls: 2, legacyGpt: 409, newGpt: 201, replay: 200,
          assetBytesIdentical: true };
      }
    });

    // Login scope: no table privilege, no rows visible outside the owner's functions; register keeps its two grantees.
    const scope = (await admin.query(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname IN ('dream','dream_style_dna','style_dna_scene','dream_scene_result') AND c.relkind='r' AND c.oid<>'style_dna_scene.installation'::regclass
        AND (has_table_privilege('dream_style_dna_scene_app',c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_any_column_privilege('dream_style_dna_scene_app',c.oid,'SELECT,INSERT,UPDATE'))`)).rows[0].n;
    assert.equal(scope, 0);
    assert.equal((await admin.query("SELECT has_column_privilege('dream_style_dna_scene_writer','dream_style_dna.originals','image','SELECT') AS v")).rows[0].v, false);
    await assert.rejects(install(sceneRollback), { message: "STYLE_DNA_SCENE_HAS_HISTORY" });
    await assert.rejects(install(a1Rollback), { message: "STYLE_DNA_ORIGINALS_HAS_HISTORY" });
    assert.deepEqual([await a2Objects(), await gpt0005()], [3, true]);
    guards.afterUse = { a2: "STYLE_DNA_SCENE_HAS_HISTORY", a1: "STYLE_DNA_ORIGINALS_HAS_HISTORY" };
    out("style-dna-scene-guards", guards);
    assert.equal((await admin.query("SELECT to_regnamespace('style_dna_scene') IS NOT NULL AS v")).rows[0].v, true);
    out("style-dna-scene", { tlsPg17: true, nextProductionBuild: true, install: "reject invalid target, rollback empty, reinstall",
      registerGrantees: registerAcl, refusedBeforeWrite: { invalid: 400, unknownTest: 404, originalMissing: 409, otherAccount: 404, writes: 0 },
      ...evidence, appLoginTablePrivileges: scope, writerReadsBytes: false, rollbackWithHistory: "STYLE_DNA_SCENE_HAS_HISTORY",
      storageWrites: writes });
  } finally {
    await new Promise(resolve => server.close(() => resolve()));
  }
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/style-dna-scene-http.mjs")) {
  process.argv.push("--http", "--plan-approval");
  globalThis[callback] = verifyStyleDnaScene;
  try { await import("./managed-project-core.pg17.mjs"); }
  finally { hook.deregister(); delete globalThis[callback]; }
}
