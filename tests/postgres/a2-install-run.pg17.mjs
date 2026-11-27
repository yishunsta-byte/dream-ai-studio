/* global console, process, URL, Buffer, setTimeout */
// P2-02 A2 install runner on an isolated TLS PG17 behind a local Supavisor-like session proxy.
// The runner sees the production shape: host aws-0-test-region-1.pooler.supabase.com, port 5432, user <role>.<ref>, TLS with a
// verified certificate for that host. The socket for exactly that host:5432 is routed to a loopback proxy, which terminates
// TLS with the cluster's certificate, rewrites the startup user <role>.<ref> -> <role> (as Supavisor does), opens its own
// verified TLS session to PG17 and pipes bytes, counting the client's simple-query ('Q') messages.
// Installer: LOGIN INHERIT NOSUPERUSER BYPASSRLS CREATEROLE CREATEDB, Style DNA 0001-0005 already applied.
// --case=<ok|encoded-password|acl|target-hash|target-port|target-host|ca-missing|ca-wrong|cert-name|approval|drop>
// Run: node --conditions=react-server --import tsx tests/postgres/a2-install-run.pg17.mjs --case=ok (P102_PG_BIN, D-drive TEMP)
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import net from "node:net";
import tls from "node:tls";
import { planA2Install, runA2Install } from "../../scripts/postgres/a2-install-run.ts";

const which = (process.argv.find(arg => arg.startsWith("--case=")) ?? "").slice(7);
const cases = ["ok", "encoded-password", "acl", "target-hash", "target-port", "target-host", "ca-missing", "ca-wrong", "cert-name", "approval", "drop"];
assert(cases.includes(which), "--case");
const pooler = "aws-0-test-region-1.pooler.supabase.com";
const policy = { id: "style-dna-scene-private-v1", epoch: 1, digest: "f0a14de1d712047dea81f9114ace0378be12846923b80f31718025156ba4f555" };

const harness = new URL("./managed-project-core.pg17.mjs", import.meta.url);
const original = (await readFile(harness, "utf8")).replaceAll("\r\n", "\n");
const roles = "CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE authenticator NOLOGIN";
const installer = "CREATE ROLE p102_migrate NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS CREATEROLE;";
const loop = 'for (const sql of sources) assert.equal((await admin.query(sql)).at(-1).command,"COMMIT");';
const tailStart = '  await admin.query("RESET ROLE");\n  const {rows:[catalog]}';
const tailEnd = "browserGrants:catalog.browser_grants}));";
const san = '",DNS:"+authHost';
for (const piece of [roles, installer, loop, tailStart, tailEnd, san]) assert.equal(original.split(piece).length, 2, piece);
const callback = Symbol.for("test.a2-install-run");
let patched = original
  .replace(roles, roles + "; CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS; GRANT anon, authenticated, service_role TO authenticator; "
    + "GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role")
  .replace(installer, `CREATE ROLE p102_migrate LOGIN PASSWORD '"+password+"' INHERIT NOSUPERUSER BYPASSRLS CREATEROLE CREATEDB;`)
  .replace(loop, `await globalThis[Symbol.for("test.a2-install-run")]({admin,connect,password,dbHost,target,projectRef,cert,key,port,loopback});`)
  .replace(original.slice(original.indexOf(tailStart), original.indexOf(tailEnd) + tailEnd.length), '  await admin.query("RESET ROLE");');
// The certificate names the pooler host, except in cert-name (it then only names the direct hosts).
if (which !== "cert-name") patched = patched.replace(san, `",DNS:"+authHost+",DNS:${pooler}"`);
const hook = registerHooks({
  load(url, context, next) { return url === harness.href ? { format: "module", shortCircuit: true, source: patched } : next(url, context); },
});

// Route only <pooler>:5432 to the proxy; count every attempt.
const routed = { attempts: 0, port: 0 };
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const [first, second] = args;
  const port = typeof first === "object" && first ? Number(first.port) : Number(first);
  const host = typeof first === "object" && first ? first.host : second;
  if (host === pooler && port === 5432) {
    routed.attempts++;
    return originalConnect.call(this, routed.port, "127.0.0.1", ...args.slice(typeof first === "object" ? 1 : 2));
  }
  return originalConnect.apply(this, args);
};

// Paused-mode read (never switches the socket to flowing mode before it is wrapped or piped).
function readExactly(socket, size) {
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const chunk = socket.read(size);
      if (chunk === null) return false;
      socket.off("readable", onReadable); socket.off("error", reject); socket.off("end", onEnd);
      resolve(chunk);
      return true;
    };
    const onReadable = () => { attempt(); };
    const onEnd = () => reject(new Error("closed"));
    socket.on("error", reject); socket.on("end", onEnd);
    if (!attempt()) socket.on("readable", onReadable);
  });
}
function startProxy({ cert, keyPem, ref, upstreamPort, dbHost, drop }) {
  const stats = { sessions: 0, queries: 0, users: [], dropped: false, upstreamClosed: Promise.resolve() };
  const server = net.createServer(async raw => {
    stats.sessions++;
    try {
      const sslRequest = await readExactly(raw, 8);
      assert.equal(sslRequest.readUInt32BE(4), 80877103);
      raw.write("S");
      const front = new tls.TLSSocket(raw, { isServer: true, cert, key: keyPem });
      front.on("error", () => {});
      const head = await readExactly(front, 4), startup = Buffer.concat([head, await readExactly(front, head.readUInt32BE(0) - 4)]);
      const fields = startup.subarray(8, startup.length - 1).toString("utf8").split("\0");
      const params = Object.fromEntries(Array.from({ length: fields.length / 2 }, (_, i) => [fields[2 * i], fields[2 * i + 1]]));
      stats.users.push(params.user);
      if (!params.user?.endsWith("." + ref)) { front.destroy(); return; }
      params.user = params.user.slice(0, -(ref.length + 1));
      const body = Buffer.from(Object.entries(params).map(([k, v]) => k + "\0" + v + "\0").join("") + "\0", "utf8");
      const rewritten = Buffer.alloc(8 + body.length);
      rewritten.writeUInt32BE(8 + body.length, 0); startup.copy(rewritten, 4, 4, 8); body.copy(rewritten, 8);
      const plain = net.connect(upstreamPort, "127.0.0.1");
      await new Promise((resolve, reject) => plain.once("connect", resolve).once("error", reject));
      const request = Buffer.alloc(8); request.writeUInt32BE(8, 0); request.writeUInt32BE(80877103, 4); plain.write(request);
      assert.equal((await readExactly(plain, 1)).toString(), "S");
      const back = tls.connect({ socket: plain, ca: cert, servername: dbHost });
      await new Promise((resolve, reject) => back.once("secureConnect", resolve).once("error", reject));
      back.on("error", () => {});
      stats.upstreamClosed = new Promise(resolve => back.once("close", resolve));
      back.write(rewritten);
      back.on("data", chunk => { if (!stats.dropped) front.write(chunk); });
      // Client -> server frames: count simple queries; in drop mode cut the client right after the bundle reaches PG.
      let pending = Buffer.alloc(0);
      front.on("data", chunk => {
        back.write(chunk);
        pending = Buffer.concat([pending, chunk]);
        while (pending.length >= 5 && pending.length >= 1 + pending.readUInt32BE(1)) {
          const type = String.fromCharCode(pending[0]), size = pending.readUInt32BE(1);
          if (type === "Q") {
            stats.queries++;
            if (drop && size > 100000) { stats.dropped = true; setTimeout(() => front.destroy(), 50); }
          }
          pending = pending.subarray(1 + size);
        }
      });
      front.on("close", () => { if (!stats.dropped) back.end(); });
    } catch { raw.destroy(); }
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve({ server, stats, port: server.address().port })));
}

const snapshot = async client => (await client.query(`SELECT md5(json_build_object(
  'ns', (SELECT json_agg(json_build_array(nspname, nspacl::text) ORDER BY nspname) FROM pg_namespace WHERE nspname !~ '^pg_'),
  'rel', (SELECT json_agg(json_build_array(c.oid::regclass::text, c.relacl::text, c.relforcerowsecurity) ORDER BY 1) FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'),
  'proc', (SELECT json_agg(json_build_array(p.oid::regprocedure::text, p.proacl::text) ORDER BY 1) FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'),
  'roles', (SELECT json_agg(json_build_array(rolname, rolcanlogin, rolinherit) ORDER BY rolname) FROM pg_roles WHERE rolname !~ '^pg_'),
  'members', (SELECT json_agg(json_build_array(roleid, member) ORDER BY 1, 2) FROM pg_auth_members),
  'defacl', (SELECT json_agg(defaclacl::text ORDER BY 1) FROM pg_default_acl))::text) AS fingerprint,
  (SELECT count(*)::int FROM pg_namespace WHERE nspname IN ('dream','dream_project_core','dream_scene_result','local_plan_materials',
    'managed_project_plan','style_dna_scene')) AS target_schemas, to_regclass('dream_style_dna.originals') IS NOT NULL AS originals`)).rows[0];

globalThis[callback] = async ({ admin, connect, password, dbHost, target, projectRef, cert, key, port }) => {
  for (const file of ["0001_install.sql", "0002_library_delete.sql", "0003_generation_recovery.sql", "0004_generation_request_model.sql",
    "0005_gpt_image_request_model.sql"]) {
    const sql = await readFile(new URL("../../lib/db/postgres/style-dna/" + file, import.meta.url), "utf8");
    assert.equal((await admin.query(sql)).at(-1).command, "COMMIT", file);
  }
  await admin.query("RESET ROLE");
  if (which === "acl") for (const kind of ["TABLES", "SEQUENCES", "FUNCTIONS"]) {
    await admin.query(`ALTER DEFAULT PRIVILEGES FOR ROLE p102_migrate GRANT ALL ON ${kind} TO anon, authenticated, service_role`);
  }
  const proxy = await startProxy({ cert, keyPem: await readFile(key, "utf8"), ref: projectRef, upstreamPort: port, dbHost, drop: which === "drop" });
  routed.port = proxy.port;
  const observer = await connect("p102_root", password, dbHost, target);
  try {
    // encoded-password: a login password with @ / : % and UTF-8, percent-encoded in the DSN and decoded once by the runner.
    const loginPassword = which === "encoded-password" ? "p@ss/w:ö%rd" + password.slice(0, 8) : password;
    if (which === "encoded-password") await observer.query(`ALTER ROLE p102_migrate PASSWORD '${loginPassword.replaceAll("'", "''")}'`);
    const approved = { connectionString: `postgresql://p102_migrate.${projectRef}:${encodeURIComponent(loginPassword)}@${pooler}:5432/${target}`,
      profile: "managed-session-live", projectRef, sessionHost: pooler, sessionPort: "5432", sessionDatabase: target,
      sessionUsername: `p102_migrate.${projectRef}`, sessionRole: "p102_migrate" };
    const reviewed = await planA2Install({ target: approved, ca: cert, policy });
    const options = { target: approved, ca: cert, expectedTargetHash: reviewed.targetHash, expectedApprovalHash: reviewed.approvalHash, policy };
    const variant = {
      "target-hash": { expectedTargetHash: "0".repeat(64) },
      "target-port": { target: { ...approved, connectionString: approved.connectionString.replace(":5432/", ":6543/"), sessionPort: "6543" } },
      "target-host": { target: { ...approved, connectionString: approved.connectionString.replace(pooler, dbHost), sessionHost: dbHost } },
      "ca-missing": { ca: "" },
      "ca-wrong": { ca: tls.rootCertificates[0] },
      approval: { expectedApprovalHash: "f".repeat(64) },
    }[which] ?? {};
    const before = await snapshot(observer);
    assert.deepEqual([before.target_schemas, before.originals], [0, false]);
    const result = await runA2Install({ ...options, ...variant });
    // The record never carries the connection string, password or CA.
    const printed = JSON.stringify(result);
    for (const secret of [password, loginPassword, encodeURIComponent(loginPassword), approved.connectionString, cert.slice(30, 90)]) assert.equal(printed.includes(secret), false);
    if (which === "drop") await Promise.race([proxy.stats.upstreamClosed, new Promise(resolve => setTimeout(resolve, 60000))]);
    const after = await snapshot(observer);
    const expected = {
      ok: ["committed", "A2_INSTALL_COMMITTED", true], "encoded-password": ["committed", "A2_INSTALL_COMMITTED", true], acl: ["not-applied", "A2_INSTALL_ACL", true],
      "target-hash": ["not-applied", "A2_INSTALL_TARGET", false], "target-port": ["not-applied", "A2_INSTALL_TARGET", false],
      "target-host": ["not-applied", "A2_INSTALL_TARGET", false], "ca-missing": ["not-applied", "A2_INSTALL_CA", false],
      "ca-wrong": ["not-applied", "A2_INSTALL_TLS", false], "cert-name": ["not-applied", "A2_INSTALL_TLS", false],
      approval: ["not-applied", "A2_INSTALL_APPROVAL", false], drop: ["unknown", "A2_INSTALL_UNCONFIRMED", true],
    }[which];
    assert.deepEqual([result.outcome, result.code, result.submitted], expected, printed);
    const network = { routedAttempts: routed.attempts, proxySessions: proxy.stats.sessions, simpleQueries: proxy.stats.queries,
      startupUsers: proxy.stats.users };
    if (["target-hash", "target-port", "target-host", "ca-missing", "approval"].includes(which)) assert.equal(routed.attempts, 0);
    if (["ca-wrong", "cert-name"].includes(which)) assert.deepEqual([routed.attempts, proxy.stats.queries], [1, 0]);
    if (["ok", "encoded-password", "acl", "drop"].includes(which)) {
      // Exactly one connection and one simple query: no retry, no follow-up statement.
      assert.deepEqual([routed.attempts, proxy.stats.sessions, proxy.stats.queries], [1, 1, 1]);
      assert.deepEqual(proxy.stats.users, [`p102_migrate.${projectRef}`]);
    }
    let state = null;
    if (which === "ok" || which === "encoded-password" || which === "drop") {
      state = (await observer.query(`SELECT (SELECT count(*)::int FROM style_dna_scene.installation) AS a2,
        (SELECT count(*)::int FROM dream_scene_result.installation) AS scene_result,
        (SELECT count(*)::int FROM dream.storage_policies) AS policies,
        (SELECT count(*)::int FROM pg_roles r, pg_namespace n WHERE r.rolname IN ('anon','authenticated','service_role','authenticator')
          AND n.nspname IN ('dream','dream_project_core','dream_scene_result','local_plan_materials','managed_project_plan','style_dna_scene','dream_style_dna')
          AND has_schema_privilege(r.oid, n.oid, 'USAGE')) AS api_usage`)).rows[0];
      // drop: the server finished the single submission although the client never saw the answer.
      assert.deepEqual(state, { a2: 1, scene_result: 1, policies: 1, api_usage: 0 });
    } else {
      assert.equal(after.fingerprint, before.fingerprint, "changed objects must be 0");
      assert.deepEqual([after.target_schemas, after.originals], [0, false]);
    }
    console.log(JSON.stringify({ stage: "a2-install-run", case: which, result, network, state,
      changedObjects: state ? null : 0 }));
  } finally {
    await observer.end();
    await Promise.race([new Promise(resolve => proxy.server.close(resolve)), new Promise(resolve => setTimeout(resolve, 2000))]);
  }
};
try { await import("./managed-project-core.pg17.mjs"); }
finally { hook.deregister(); net.Socket.prototype.connect = originalConnect; delete globalThis[callback]; }
