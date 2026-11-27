import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { inspectMigrationTarget, type MigrationTarget } from "../../lib/db/postgres/migration-target";
import { a2InstallBundle } from "./a2-install-bundle";

// P2-02 A2 install runner (local candidate). The only execution path for the reviewed bundle (a2-install-bundle.ts,
// 0000_acl_gate.sql): one pg client, one simple-protocol client.query(bundle) and nothing else.
//   1. Before any connection: the approved target is bound with the existing inspectMigrationTarget profile
//      managed-session-live (project ref, Supavisor host aws-N-<region>.pooler.supabase.com, port 5432, database, routed
//      role.ref username, PostgreSQL role) and must equal the reviewed targetHash; a CA is required; the bundle is rebuilt
//      from the fixed sources and its approval hash (target + bundle + file hashes) must equal the reviewed value.
//   2. TLS with certificate verification (rejectUnauthorized, the given CA, servername = the bound host).
//   3. The bundle is submitted exactly once. Inside it the identity check and the ACL gate run before the first DDL.
//   4. No retry, compensation or follow-up statement of any kind. A failure after submission is "unknown" unless the
//      server named a pre-DDL refusal (A2_INSTALL_IDENTITY, A2_INSTALL_ACL): the statements before the error committed per
//      file, so the operator inspects the catalog before deciding anything.
// The record carries hashes, codes and the gate's DETAIL only: no connection string, password, CA or environment.
export type A2InstallOutcome = "not-applied" | "committed" | "unknown";
export type A2InstallRecord = Readonly<{ ok: boolean; outcome: A2InstallOutcome; code: string; targetHash: string | null;
  approvalHash: string | null; bundleSha256: string | null; submitted: boolean; sqlstate: string | null; detail: string | null }>;
export type A2InstallRunOptions = Readonly<{
  target: MigrationTarget; ca: string; expectedTargetHash: string; expectedApprovalHash: string;
  policy: Readonly<{ id: string; epoch: number; digest: string }>; dryRun?: boolean;
}>;
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const hex64 = /^[a-f0-9]{64}$/;
const preDdl = new Set(["A2_INSTALL_IDENTITY", "A2_INSTALL_ACL"]);
const tlsCodes = new Set(["SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT", "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_HAS_EXPIRED", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "CERT_SIGNATURE_FAILURE"]);

export function a2InstallApprovalHash(targetHash: string, bundle: Readonly<{ sha256: string; files: readonly { path: string; sha256: string }[] }>) {
  return sha(JSON.stringify({ runner: "a2-install-v1", targetHash, bundleSha256: bundle.sha256, files: bundle.files }));
}

/**
 * The one DSN parse every mode uses before anything else: the shared managed-session-live check (inspectMigrationTarget,
 * unchanged for its other callers) plus a strict decode of the password, which that check only tests for presence.
 * A malformed percent escape or invalid UTF-8 anywhere in the user, database or password throws here, so plan, dry-run and
 * apply refuse it alike and apply connects with exactly these decoded values. The values never leave this object.
 */
function bindA2Target(input: MigrationTarget) {
  if (input.profile !== "managed-session-live") throw new Error("A2_INSTALL_TARGET");
  // Raw text first: the WHATWG URL parser silently drops tab/CR/LF anywhere and trims C0 controls and spaces at both ends,
  // so a DSN must already be fully percent-encoded. Any control character, space or DEL in the raw DSN or in a raw binding
  // value is refused before the URL parser or the shared check sees it.
  const unsafe = (value: unknown) => typeof value !== "string" || [...value].some(ch => ch.codePointAt(0)! <= 0x20 || ch.codePointAt(0) === 0x7f);
  if (unsafe(input.connectionString) || [input.projectRef, input.sessionHost, input.sessionPort, input.sessionDatabase, input.sessionUsername,
    input.sessionRole].some(unsafe)) throw new Error("A2_INSTALL_TARGET");
  const target = inspectMigrationTarget(input);
  const url = new URL(input.connectionString);
  const decode = (value: string) => {
    const decoded = decodeURIComponent(value);
    if (!decoded || [...decoded].some(ch => ch.codePointAt(0)! < 0x20 || ch.codePointAt(0) === 0x7f)) throw new Error("A2_INSTALL_TARGET");
    return decoded;
  };
  const dsn = Object.freeze({ host: url.hostname, port: target.port, database: target.database, user: decode(url.username),
    password: decode(url.password) });
  if (dsn.host !== input.sessionHost || dsn.user !== input.sessionUsername || dsn.database !== input.sessionDatabase) throw new Error("A2_INSTALL_TARGET");
  return { target, dsn };
}

/** Binding values reviewers compare before approval; reads no network and no secret beyond parsing the URL. */
export async function planA2Install(options: Omit<A2InstallRunOptions, "expectedTargetHash" | "expectedApprovalHash" | "dryRun">) {
  const { target } = bindA2Target({ ...options.target, profile: "managed-session-live" });
  const bundle = await a2InstallBundle({ projectRef: options.target.projectRef ?? "", database: target.database, installer: target.username,
    policy: options.policy });
  return Object.freeze({ targetHash: target.targetHash, approvalHash: a2InstallApprovalHash(target.targetHash, bundle), bundleSha256: bundle.sha256 });
}

export async function runA2Install(options: A2InstallRunOptions): Promise<A2InstallRecord> {
  const record = (fields: Partial<A2InstallRecord> & { outcome: A2InstallOutcome; code: string }): A2InstallRecord => Object.freeze({
    ok: fields.outcome === "committed", targetHash: null, approvalHash: null, bundleSha256: null, submitted: false, sqlstate: null, detail: null, ...fields });
  // 1. Binding, before any network access.
  let bound0: ReturnType<typeof bindA2Target>;
  try { bound0 = bindA2Target(options.target); }
  catch { return record({ outcome: "not-applied", code: "A2_INSTALL_TARGET" }); }
  const { target, dsn } = bound0;
  if (!hex64.test(options.expectedTargetHash) || options.expectedTargetHash !== target.targetHash) {
    return record({ outcome: "not-applied", code: "A2_INSTALL_TARGET", targetHash: target.targetHash });
  }
  if (typeof options.ca !== "string" || !options.ca.includes("-----BEGIN CERTIFICATE-----")) {
    return record({ outcome: "not-applied", code: "A2_INSTALL_CA", targetHash: target.targetHash });
  }
  let bundle: Awaited<ReturnType<typeof a2InstallBundle>>;
  try {
    bundle = await a2InstallBundle({ projectRef: options.target.projectRef!, database: target.database, installer: target.username, policy: options.policy });
  } catch { return record({ outcome: "not-applied", code: "A2_INSTALL_SOURCE", targetHash: target.targetHash }); }
  const approvalHash = a2InstallApprovalHash(target.targetHash, bundle);
  const bound = { targetHash: target.targetHash, approvalHash, bundleSha256: bundle.sha256 };
  if (!hex64.test(options.expectedApprovalHash) || options.expectedApprovalHash !== approvalHash) {
    return record({ outcome: "not-applied", code: "A2_INSTALL_APPROVAL", ...bound });
  }
  // A valid dry-run is a success: every binding matched and nothing was sent.
  if (options.dryRun) return Object.freeze({ ...record({ outcome: "not-applied", code: "A2_INSTALL_DRY_RUN", ...bound }), ok: true });

  // 2. One verified TLS connection. servername comes from the bound host (pg sets it for a non-IP host).
  const client = new pg.Client({ host: dsn.host, port: dsn.port, database: dsn.database, user: dsn.user, password: dsn.password,
    ssl: { rejectUnauthorized: true, ca: options.ca }, connectionTimeoutMillis: 10_000, application_name: "dream-a2-install" });
  let broken = false;
  client.on("error", () => { broken = true; });
  try {
    try { await client.connect(); }
    catch (error) {
      const code = (error as { code?: string }).code ?? "";
      return record({ outcome: "not-applied", code: tlsCodes.has(code) ? "A2_INSTALL_TLS" : "A2_INSTALL_CONNECT", ...bound });
    }
    // 3. Exactly one submission. No parameters: simple protocol, first error abandons the rest of the text.
    const submitted = true;
    try {
      await client.query(bundle.sql);
      if (broken) return record({ outcome: "unknown", code: "A2_INSTALL_UNCONFIRMED", submitted, ...bound });
      return record({ outcome: "committed", code: "A2_INSTALL_COMMITTED", submitted, ...bound });
    } catch (error) {
      const e = error as { code?: string; message?: string; detail?: string };
      const named = typeof e.message === "string" && preDdl.has(e.message) && e.code === "P0001";
      return record({ outcome: named ? "not-applied" : "unknown", code: named ? e.message! : "A2_INSTALL_UNCONFIRMED", submitted,
        sqlstate: typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code) ? e.code : null,
        detail: named && typeof e.detail === "string" ? e.detail.slice(0, 2000) : null, ...bound });
    }
  } finally {
    // 4. Close only; never a second statement on this or another connection.
    await client.end().catch(() => {});
  }
}

const envKeys = ["DREAM_A2_INSTALL_URL", "DREAM_A2_INSTALL_PROJECT_REF", "DREAM_A2_INSTALL_SESSION_HOST", "DREAM_A2_INSTALL_SESSION_PORT",
  "DREAM_A2_INSTALL_SESSION_DATABASE", "DREAM_A2_INSTALL_SESSION_USERNAME", "DREAM_A2_INSTALL_SESSION_ROLE", "DREAM_A2_INSTALL_CA",
  "DREAM_A2_INSTALL_TARGET_HASH", "DREAM_A2_INSTALL_APPROVAL_HASH", "DREAM_A2_INSTALL_POLICY_ID", "DREAM_A2_INSTALL_POLICY_EPOCH",
  "DREAM_A2_INSTALL_POLICY_DIGEST"] as const;
export async function runA2InstallCli(args: readonly string[], env: Readonly<Record<string, string | undefined>>) {
  const mode = args[0];
  if (args.length !== 1 || !["plan", "dry-run", "apply"].includes(mode)) return record0("A2_INSTALL_USAGE");
  const v: Record<string, string> = {};
  for (const key of envKeys) v[key] = typeof env[key] === "string" ? env[key]! : "";
  const target: MigrationTarget = { connectionString: v.DREAM_A2_INSTALL_URL, profile: "managed-session-live", projectRef: v.DREAM_A2_INSTALL_PROJECT_REF,
    sessionHost: v.DREAM_A2_INSTALL_SESSION_HOST, sessionPort: v.DREAM_A2_INSTALL_SESSION_PORT, sessionDatabase: v.DREAM_A2_INSTALL_SESSION_DATABASE,
    sessionUsername: v.DREAM_A2_INSTALL_SESSION_USERNAME, sessionRole: v.DREAM_A2_INSTALL_SESSION_ROLE };
  const policy = { id: v.DREAM_A2_INSTALL_POLICY_ID, epoch: Number(v.DREAM_A2_INSTALL_POLICY_EPOCH), digest: v.DREAM_A2_INSTALL_POLICY_DIGEST };
  if (mode === "plan") {
    try { return Object.freeze({ ok: true, outcome: "not-applied" as const, code: "A2_INSTALL_PLAN", ...(await planA2Install({ target, ca: v.DREAM_A2_INSTALL_CA, policy })) }); }
    catch { return record0("A2_INSTALL_TARGET"); }
  }
  return runA2Install({ target, ca: v.DREAM_A2_INSTALL_CA, expectedTargetHash: v.DREAM_A2_INSTALL_TARGET_HASH,
    expectedApprovalHash: v.DREAM_A2_INSTALL_APPROVAL_HASH, policy, dryRun: mode === "dry-run" });
}
function record0(code: string) { return Object.freeze({ ok: false, outcome: "not-applied" as const, code }); }

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Usage: node --conditions=react-server --import tsx scripts/postgres/a2-install-run.ts <plan|dry-run|apply>
  // Values come from the DREAM_A2_INSTALL_* environment only; output is one JSON record without them.
  const result = await runA2InstallCli(process.argv.slice(2), process.env);
  process.stdout.write(JSON.stringify(result) + "\n");
  process.exitCode = result.ok ? 0 : 1;
}
