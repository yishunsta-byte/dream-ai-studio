import "server-only";

import { createHash } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { v7 } from "uuid";
import { z } from "zod";
import { authMode, supabasePublicConfig } from "@/lib/auth/config";
import { isSceneResultError, registerManagedSceneResult, type SceneResultCode } from "@/lib/cloud/managed-scene-result";
import { openManagedSceneResult, type ManagedSceneResultConnection } from "@/lib/cloud/managed-scene-result-connection";
import { withActorTransaction, type ActorTransactionOptions } from "@/lib/db/postgres/transaction";
import { actorFromVerifiedUserId, isVerifiedActor, type ActorTransaction, type VerifiedActor } from "@/lib/db/postgres/types";
import { privateStorageTransportConfig } from "@/lib/storage/supabase/config";
import { smallBody } from "@/lib/storage/supabase/reader";
import { createStyleDnaAdminAccess, styleDnaAdminDefaults, styleDnaJson } from "./style-dna-admin-http";
import { openStyleDnaStore, type StyleDnaStore } from "./style-dna-store";
import type { StyleDnaProviderOriginal } from "./style-dna-provider";

// P2-02 A2: POST /api/admin/style-dna/{id}/tests/{testId}/scene-candidate puts a Style DNA test image on a shorts scene.
// Two steps (Master msg_b23e074621fd, Shots msg_0659f9b141b6):
//   1) the kept provider image (style-dna 0006) is closed as a ready, private asset by the dedicated login
//      dream_style_dna_scene_app (style-dna-scene 0001), in the existing private managed-generation bucket and storage policy;
//   2) the unchanged dream_scene_result.register() is called as dream_scene_result_app with the same request id and the sha256
//      held by the server. Project, revision, approved plan, produce stage, ownership and receipt checks stay inside register().
// A request id binds record, test, project, scene and revision (different binding: 409 request_conflict). Between the steps a
// retry with the same id reuses the same asset and request id. Success is answered only after register() created or replayed.
export const styleDnaSceneCandidateInput = z.strictObject({
  requestId: z.uuid(), authorized: z.literal(true), projectId: z.uuid(), projectRevision: z.int().min(1).max(9007199254740990),
  sceneId: z.uuid(),
});
export type StyleDnaSceneCandidate = {
  requestId: string; recordId: string; testId: string; projectId: string; sceneId: string;
  assetId: string; versionId: string; version: number; outcome: "created" | "replayed" | "existing";
};
/** Error codes of this route (body `{ code }`, plus `requestId` for in_progress). */
export const styleDnaSceneCandidateCodes = {
  invalid_input: 400, not_found: 404, original_missing: 409, request_conflict: 409, in_progress: 409,
  stale_project_revision: 409, plan_not_approved: 409, stage_locked: 409, asset_not_ready: 409, storage_unavailable: 503,
} as const;
type Code = keyof typeof styleDnaSceneCandidateCodes;
const refusalCodes: Record<SceneResultCode, Code> = {
  INVALID_INPUT: "invalid_input", NOT_FOUND: "not_found", CONFLICT: "stale_project_revision",
  PLAN_NOT_APPROVED: "plan_not_approved", STAGE_LOCKED: "stage_locked", ASSET_NOT_READY: "asset_not_ready",
};
const problem = (code: Code, extra: Record<string, string> = {}) => styleDnaJson({ code, ...extra }, styleDnaSceneCandidateCodes[code]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const receiptLifetimeMs = 30 * 24 * 60 * 60 * 1000;
export const styleDnaSceneRole = "dream_style_dna_scene_app";

type Env = Readonly<Record<string, string | undefined>>;
type Reserved = { r_state: "pending" | "registered" | "existing" | "refused" | "conflict" | "original_missing" | "in_progress";
  r_request: string; r_asset: string | null; r_sha256: string | null; r_committed: boolean | null; r_incoming_key: string | null;
  r_object_key: string | null; r_version_id: string | null; r_version: string | null; r_refused: SceneResultCode | null };
export type StyleDnaSceneStorage = {
  ready(signal: AbortSignal): Promise<boolean>;
  put(key: string, original: StyleDnaProviderOriginal, signal: AbortSignal): Promise<"ok" | "retry" | "invalid">;
  remove(key: string, signal: AbortSignal): Promise<boolean>;
};
export type StyleDnaSceneConnection = { pool: Pick<Pool, "connect">; prepareSession: NonNullable<ActorTransactionOptions["prepareSession"]>;
  storage: StyleDnaSceneStorage; bucket: string; policyId: string };

const installation = `SELECT EXISTS (SELECT FROM style_dna_scene.installation WHERE version=1 AND project_ref=$1)
  AND current_user::text=$2 AND current_user=session_user AND current_setting('server_version_num')::int/10000=17
  AND EXISTS (SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl)
  AND EXISTS (SELECT FROM pg_roles r WHERE r.rolname=current_user AND r.rolcanlogin
    AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolinherit)
    AND NOT EXISTS (SELECT FROM pg_auth_members m WHERE m.member=r.oid OR (m.roleid=r.oid AND (m.set_option OR m.inherit_option))))
  AND EXISTS (SELECT FROM pg_roles w WHERE w.rolname='dream_style_dna_scene_writer' AND NOT w.rolcanlogin
    AND NOT (w.rolsuper OR w.rolbypassrls OR w.rolcreaterole OR w.rolcreatedb OR w.rolreplication OR w.rolinherit)
    AND NOT EXISTS (SELECT FROM pg_auth_members m WHERE m.member=w.oid OR (m.roleid=w.oid AND (m.set_option OR m.inherit_option))))
  AND NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('dream','dream_style_dna','style_dna_scene') AND c.relkind IN ('r','v','m','p')
      AND c.oid<>'style_dna_scene.installation'::regclass
      AND (has_table_privilege(c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        OR has_any_column_privilege(c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) AS ready`;

function sceneSession(ref: string): NonNullable<ActorTransactionOptions["prepareSession"]> {
  return async (client: Pick<PoolClient, "query">) => {
    await client.query("SET LOCAL search_path=pg_catalog; SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='6s'; SET LOCAL idle_in_transaction_session_timeout='15s'");
    const { rows: [state] } = await client.query<{ ready: boolean }>(installation, [ref, styleDnaSceneRole]);
    if (!state?.ready) throw new Error("Style DNA scene login unavailable");
  };
}

/** Private bucket transport (the managed-generation bucket, key and policy). Only a read-back proves a write. */
export function createStyleDnaSceneStorage(options: Parameters<typeof privateStorageTransportConfig>[0]): StyleDnaSceneStorage {
  const config = privateStorageTransportConfig(options);
  const auth = { apikey: config.credential.key, authorization: "Bearer " + config.credential.key };
  const root = config.projectUrl.replace(/\/$/, "") + "/storage/v1/";
  const encodedKey = (key: string) => key.split("/").map(encodeURIComponent).join("/");
  const init = (signal: AbortSignal) => ({ headers: auth, signal, redirect: "error" as const, credentials: "omit" as const, cache: "no-store" as const });
  async function verify(key: string, original: StyleDnaProviderOriginal, signal: AbortSignal) {
    const response = await fetch(root + "object/authenticated/" + config.bucket + "/" + encodedKey(key), init(signal));
    if (!response.ok || !response.body) { await response.body?.cancel(); return "retry" as const; }
    const reader = response.body.getReader();
    const hash = createHash("sha256");
    let read = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        read += chunk.value.length;
        if (read > original.bytes.length) return "invalid" as const;
        hash.update(chunk.value);
      }
      return read === original.bytes.length && hash.digest("hex") === original.meta.sha256 ? "ok" as const : "invalid" as const;
    } finally { await reader.cancel().catch(() => {}); }
  }
  return {
    async ready(signal) {
      const response = await fetch(root + "bucket/" + config.bucket, init(signal));
      if (!response.ok) { await response.body?.cancel(); return false; }
      const value = JSON.parse((await smallBody(response)).toString("utf8"));
      return value?.id === config.bucket && value.public === false;
    },
    async put(key, original, signal) {
      if (original.bytes.length > config.maxBytes) return "invalid";
      const response = await fetch(root + "object/" + config.bucket + "/" + encodedKey(key), {
        method: "POST", headers: { ...auth, "content-type": original.meta.mime, "x-upsert": "false" },
        body: new Uint8Array(original.bytes), signal, redirect: "error", credentials: "omit",
      });
      // An earlier upload of the same key can have succeeded unseen (409 then); the read-back decides.
      await response.body?.cancel();
      return verify(key, original, signal);
    },
    async remove(key, signal) {
      const response = await fetch(root + "object/" + config.bucket + "/" + encodedKey(key), { method: "DELETE", ...init(signal) });
      await response.body?.cancel();
      return response.ok || response.status === 404;
    },
  };
}

let runtime: { signature: string; connection: StyleDnaSceneConnection } | undefined;
/** DREAM_STYLE_DNA_SCENE_BACKEND=supabase-postgres (or loopback-pg17 outside production for the local PG17 rehearsal). */
export function openStyleDnaScene(env: Env = process.env): StyleDnaSceneConnection | null {
  const mode = env.DREAM_STYLE_DNA_SCENE_BACKEND;
  if ((mode !== "supabase-postgres" && mode !== "loopback-pg17") || authMode(env) !== "supabase") return null;
  if (mode === "loopback-pg17" && env.NODE_ENV === "production" && env.DREAM_STYLE_DNA_SCENE_LOOPBACK_REHEARSAL !== "1") return null;
  const ref = supabasePublicConfig(env)?.url.match(/^https:\/\/([a-z0-9]{20})\.supabase\.co$/)?.[1];
  const raw = env.DREAM_STYLE_DNA_SCENE_DB_URL, policyId = env.DREAM_GENERATION_STORAGE_POLICY ?? "";
  if (!ref || !raw || !/^[a-z0-9][a-z0-9.-]{0,79}$/.test(policyId)) return null;
  try {
    const url = new URL(raw);
    const host = url.hostname, user = decodeURIComponent(url.username), password = decodeURIComponent(url.password);
    const direct = host === "db." + ref + ".supabase.co" && user === styleDnaSceneRole;
    const session = /^aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(host) && user === styleDnaSceneRole + "." + ref;
    if ((!direct && !session) || !["postgresql:", "postgres:"].includes(url.protocol) || url.port !== "5432" ||
      url.pathname !== "/postgres" || !password || url.search || url.hash) return null;
    const ca = env.DREAM_STYLE_DNA_SCENE_DB_CA?.trim();
    const bucket = env.DREAM_GENERATION_PRIVATE_BUCKET ?? "", key = env.DREAM_GENERATION_STORAGE_KEY ?? "";
    const projectUrl = mode === "loopback-pg17" ? env.DREAM_STYLE_DNA_SCENE_LOOPBACK_URL ?? "" : "https://" + ref + ".supabase.co";
    const signature = JSON.stringify([mode, raw, ca, bucket, key, policyId, projectUrl]);
    if (runtime) return runtime.signature === signature ? runtime.connection : null;
    const storage = createStyleDnaSceneStorage({ profile: mode === "loopback-pg17" ? "synthetic" : "managed", projectUrl, projectRef: ref,
      bucket, privateBucket: true, credential: { mode: "service-role", key }, maxBytes: 16 * 1024 * 1024, timeoutMs: 20_000, maxConcurrent: 2 });
    const pool = new Pool({ host, port: 5432, database: "postgres", user, password,
      ssl: { rejectUnauthorized: true, servername: host, ...(ca && { ca }) }, max: 3, idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 4000, allowExitOnIdle: true });
    pool.on("error", () => { /* Idle connection failures are private. */ });
    runtime = { signature, connection: { pool, prepareSession: sceneSession(ref), storage, bucket, policyId } };
    return runtime.connection;
  } catch { return null; }
}

type Deps = typeof styleDnaAdminDefaults & {
  store: () => StyleDnaStore | null;
  scene: (env: Env) => StyleDnaSceneConnection | null;
  result: (env: Env) => ManagedSceneResultConnection | null;
};
const defaults: Deps = { ...styleDnaAdminDefaults, store: openStyleDnaStore, scene: openStyleDnaScene, result: openManagedSceneResult };

export function createStyleDnaSceneCandidateHttp(overrides: Partial<Deps> = {}) {
  const deps: Deps = { ...defaults, ...overrides };
  const access = createStyleDnaAdminAccess(deps);
  async function post(owner: string, recordId: string, testId: string, raw: unknown): Promise<Response> {
    const input = styleDnaSceneCandidateInput.safeParse(raw);
    if (!input.success || !uuid.test(recordId) || !uuid.test(testId)) return problem("invalid_input");
    const body = { ...input.data, requestId: input.data.requestId.toLowerCase(), projectId: input.data.projectId.toLowerCase(),
      sceneId: input.data.sceneId.toLowerCase() };
    const store = deps.store(), scene = deps.scene(deps.env), result = deps.result(deps.env);
    if (!store?.providerOriginal || !scene || !result) return problem("storage_unavailable");
    let actor: VerifiedActor;
    try { actor = actorFromVerifiedUserId(owner); } catch { return problem("storage_unavailable"); }
    if (!isVerifiedActor(actor)) return problem("storage_unavailable");
    const record = await store.get(owner, recordId) as { tests?: { id: string }[] } | undefined;
    if (!record?.tests?.some(test => test.id === testId)) return problem("not_found");
    const original = await store.providerOriginal(owner, recordId, testId);
    if (!original) return problem("original_missing");
    const sceneTx = <T>(run: (tx: ActorTransaction) => Promise<T>) =>
      withActorTransaction(scene.pool, actor, run, { prepareSession: scene.prepareSession });
    // Step 1a: bind the request id and reserve (or reuse) the test's asset.
    const reserved = await sceneTx(async tx => (await tx.query<Reserved>(`SELECT * FROM style_dna_scene.reserve(
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`, [body.requestId, recordId, testId, body.projectId, body.sceneId,
      body.projectRevision, original.meta.mime, original.meta.sha256, original.meta.byteLength, original.meta.width, original.meta.height,
      scene.bucket, scene.policyId, Array.from({ length: 8 }, () => v7())])).rows[0]);
    if (!reserved) return problem("storage_unavailable");
    const answer = (outcome: StyleDnaSceneCandidate["outcome"], versionId: string, version: number, status: 200 | 201) =>
      styleDnaJson({ requestId: body.requestId, recordId, testId, projectId: body.projectId, sceneId: body.sceneId,
        assetId: reserved.r_asset, versionId, version, outcome } satisfies StyleDnaSceneCandidate | Record<string, unknown>, status);
    // A replayed or refused answer still clears a staging key that a late write put back (best effort, own rows only).
    if (reserved.r_state !== "pending") await cleanStaging(scene, sceneTx).catch(() => { /* The asset stays on the cleanup list. */ });
    switch (reserved.r_state) {
      case "conflict": return problem("request_conflict");
      case "original_missing": return problem("original_missing");
      case "in_progress": return problem("in_progress", { requestId: reserved.r_request });
      case "existing": return answer("existing", reserved.r_version_id!, Number(reserved.r_version), 200);
      case "registered": return answer("replayed", reserved.r_version_id!, Number(reserved.r_version), 200);
      case "refused": return problem(refusalCodes[reserved.r_refused!] ?? "storage_unavailable");
    }
    if (reserved.r_state !== "pending" || !reserved.r_asset || !reserved.r_sha256 || !reserved.r_incoming_key || !reserved.r_object_key) {
      return problem("storage_unavailable");
    }
    // Step 1b: upload (incoming, then final), read both back, close the asset as ready, then clear the staging copy.
    if (!reserved.r_committed) {
      const signal = AbortSignal.timeout(25_000);
      if (!await scene.storage.ready(signal)) return problem("storage_unavailable");
      // Every staging write attempt is recorded once it returned, whatever the outcome: a write that lands after another
      // request already cleaned this asset's staging key puts the key back on the cleanup list.
      let staged: Awaited<ReturnType<StyleDnaSceneStorage["put"]>>;
      try { staged = await scene.storage.put(reserved.r_incoming_key, original, signal); }
      finally { await sceneTx(tx => tx.query("SELECT style_dna_scene.staged($1)", [body.requestId])); }
      if (staged !== "ok" || await scene.storage.put(reserved.r_object_key, original, signal) !== "ok") return problem("storage_unavailable");
      const committed = await sceneTx(async tx => (await tx.query<{ ok: boolean }>(
        "SELECT style_dna_scene.commit($1,$2) AS ok", [body.requestId, receiptLifetimeMs])).rows[0]?.ok === true);
      if (!committed) {
        // Another copy of this request id may have closed the asset and cleaned staging before this write landed.
        await cleanStaging(scene, sceneTx).catch(() => { /* The asset stays on the cleanup list. */ });
        return problem("storage_unavailable");
      }
    }
    await cleanStaging(scene, sceneTx).catch(() => { /* The pending notice stays for the next request. */ });
    // Step 2: the unchanged registration, same request id, the hash recorded in step 1.
    let saved: { versionId: string; version: number; duplicate: boolean } | undefined;
    let refused: SceneResultCode | undefined;
    try {
      saved = await withActorTransaction(result.pool, actor, tx => registerManagedSceneResult(tx, { requestId: body.requestId,
        projectId: body.projectId, sceneId: body.sceneId, assetId: reserved.r_asset!, sha256: reserved.r_sha256!, revision: body.projectRevision }),
      { prepareSession: result.prepareSession, preserveDomainError: isSceneResultError });
    } catch (error) {
      if (!isSceneResultError(error) || !Object.hasOwn(refusalCodes, error.code)) return problem("storage_unavailable");
      refused = error.code as SceneResultCode;
    }
    const finished = await sceneTx(async tx => (await tx.query<{ state: string }>(
      "SELECT style_dna_scene.finish($1,$2,$3,$4) AS state", [body.requestId, saved?.versionId ?? null, saved?.version ?? null, refused ?? null])).rows[0]?.state);
    if (refused) return finished === "refused" ? problem(refusalCodes[refused]) : problem("storage_unavailable");
    if (finished !== "registered" || !saved) return problem("storage_unavailable");
    return answer(saved.duplicate ? "replayed" : "created", saved.versionId, saved.version, saved.duplicate ? 200 : 201);
  }
  return {
    post: (request: Request, route: { params: Promise<{ id: string; testId: string }> }) => access.withJson(request, async (owner, raw) => {
      const { id, testId } = await route.params;
      try { return await post(owner, id.toLowerCase(), testId.toLowerCase(), raw); } catch { return problem("storage_unavailable"); }
    }),
  };
}

async function cleanStaging(scene: StyleDnaSceneConnection, sceneTx: <T>(run: (tx: ActorTransaction) => Promise<T>) => Promise<T>) {
  // r_since is read before the delete: only staging writes recorded up to then count as removed.
  const pending = await sceneTx(async tx => (await tx.query<{ object_id: string; incoming_key: string; r_since: Date }>(
    "SELECT object_id, incoming_key, r_since FROM style_dna_scene.pending_cleanup()")).rows[0]);
  if (!pending) return;
  if (!await scene.storage.remove(pending.incoming_key, AbortSignal.timeout(4_000))) return;
  await sceneTx(tx => tx.query("SELECT style_dna_scene.finish_cleanup($1,$2)", [pending.object_id, pending.r_since]));
}

export const styleDnaSceneCandidateHttp = createStyleDnaSceneCandidateHttp();
