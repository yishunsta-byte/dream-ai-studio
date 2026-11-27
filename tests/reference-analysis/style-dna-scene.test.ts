import { createHash } from "node:crypto";
import { v7 } from "uuid";
import { describe, expect, it, vi } from "vitest";
import { SceneResultError } from "@/lib/cloud/managed-scene-result";
import { createStyleDnaSceneCandidateHttp, styleDnaSceneCandidateCodes, type StyleDnaSceneConnection } from "@/lib/reference-analysis/style-dna-scene";
import type { StyleDnaStore } from "@/lib/reference-analysis/style-dna-store";

vi.mock("server-only", () => ({}));

// P2-02 A2 focused contract: request shape, refusals before any write, the step order and the answer DTO. The database and
// storage paths themselves run in tests/postgres/style-dna-scene-http.mjs (real Next build, TLS PG17).
const origin = "https://studio.example.invalid";
const owner = "10000000-0000-4000-8000-000000000001";
const record = v7(), test = v7(), project = v7(), scene = v7(), asset = v7(), version = v7();
const bytes = Buffer.from("89504e470d0a1a0a0000", "hex");
const original = { bytes, meta: { mime: "image/png" as const, sha256: createHash("sha256").update(bytes).digest("hex"), width: 4, height: 3, byteLength: bytes.length } };
const route = (id = record, testId = test) => ({ params: Promise.resolve({ id, testId }) });
const request = (body: unknown) => new Request(origin + "/api/admin/style-dna/" + record + "/tests/" + test + "/scene-candidate", {
  method: "POST", headers: { origin, host: new URL(origin).host, "content-type": "application/json" }, body: JSON.stringify(body) });
const input = (extra: Record<string, unknown> = {}) => ({ requestId: v7(), authorized: true, projectId: project, projectRevision: 3, sceneId: scene, ...extra });

type Step = { sql: string; values: unknown[] };
function harness(options: { reserve?: Record<string, unknown>; register?: () => unknown; storeOriginal?: boolean; tests?: string[] } = {}) {
  const steps: Step[] = [], puts: string[] = [];
  const reserve = { r_state: "pending", r_request: null, r_asset: asset, r_sha256: original.meta.sha256, r_committed: false,
    r_incoming_key: owner + "/incoming/a/b", r_object_key: owner + "/assets/" + asset + "/" + original.meta.sha256 + ".png",
    r_version_id: null, r_version: null, r_refused: null, ...options.reserve };
  const client = (rows: (sql: string) => unknown[]) => ({
    async connect() {
      return { async query(sql: string, values: unknown[] = []) {
        steps.push({ sql, values });
        if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) return { rows: [], command: sql.split(" ")[0] };
        if (sql.startsWith("SET LOCAL") || sql.includes("set_config")) return { rows: [] };
        return { rows: rows(sql) };
      }, release() {}, on() {}, off() {}, removeListener() {} };
    },
  });
  const scenePool = client(sql => sql.includes("reserve(") ? [reserve] : sql.includes("commit(") ? [{ ok: true }]
    : sql.includes("finish(") ? [{ state: steps.at(-1)!.values[3] ? "refused" : "registered" }] : []);
  const resultPool = client(sql => {
    if (!sql.includes("register(")) return [];
    const outcome = options.register?.() ?? { r_outcome: "CREATED", r_version_id: version, r_version: "1" };
    return [outcome];
  });
  const storage = { ready: vi.fn(async () => true), put: vi.fn(async (key: string): Promise<"ok" | "retry" | "invalid"> => { puts.push(key); return "ok"; }), remove: vi.fn(async () => true) };
  const connection: StyleDnaSceneConnection = { pool: scenePool as never, prepareSession: async () => {}, storage, bucket: "generation-private", policyId: "p" };
  const store = { get: vi.fn(async () => ({ tests: (options.tests ?? [test]).map(id => ({ id })) })),
    providerOriginal: vi.fn(async () => options.storeOriginal === false ? undefined : original) } as unknown as StyleDnaStore;
  const http = createStyleDnaSceneCandidateHttp({
    authenticate: async () => ({ kind: "verified", userId: owner, email: "admin@example.invalid" }) as never,
    env: { DREAM_SITE_URL: origin }, store: () => store, scene: () => connection,
    result: () => ({ pool: resultPool as never, prepareSession: async () => {} }),
  });
  return { http, steps, puts, storage };
}
const call = async (h: ReturnType<typeof harness>, body: unknown, at = route()) => {
  const response = await h.http.post(request(body), at);
  return { status: response.status, body: await response.json() as Record<string, unknown> };
};

describe("Style DNA 시험 이미지 → 장면 후보(P2-02 A2)", () => {
  it("본문은 strict이고, 잘못된 값·모르는 시험·원본 없는 시험은 저장 단계 전에 거절한다", async () => {
    const h = harness();
    expect((await call(h, { ...input(), extra: 1 })).status).toBe(400);
    expect((await call(h, input({ authorized: false }))).status).toBe(400);
    expect((await call(h, input({ projectRevision: 0 }))).status).toBe(400);
    expect((await call(h, input(), route("not-a-uuid"))).status).toBe(400);
    expect(await call(harness({ tests: [] }), input())).toEqual({ status: 404, body: { code: "not_found" } });
    expect(await call(harness({ storeOriginal: false }), input())).toEqual({ status: 409, body: { code: "original_missing" } });
    expect(h.steps.filter(step => step.sql.includes("style_dna_scene."))).toHaveLength(0);
  });
  it("저장소·등록 연결이 없으면 503이고 아무것도 쓰지 않는다", async () => {
    const h = harness();
    const http = createStyleDnaSceneCandidateHttp({ authenticate: async () => ({ kind: "verified", userId: owner, email: "a@example.invalid" }) as never,
      env: { DREAM_SITE_URL: origin }, store: () => null, scene: () => null, result: () => null });
    const response = await http.post(request(input()), route());
    expect([response.status, await response.json()]).toEqual([503, { code: "storage_unavailable" }]);
    expect(h.puts).toHaveLength(0);
  });
  it("예약 → 두 키 업로드 → 자료 닫기 → 같은 요청 번호로 register → 기록 순서로 201을 돌려준다", async () => {
    const h = harness();
    const body = input();
    const reply = await call(h, body);
    expect(reply).toEqual({ status: 201, body: { requestId: body.requestId, recordId: record, testId: test, projectId: project, sceneId: scene,
      assetId: asset, versionId: version, version: 1, outcome: "created" } });
    const order = h.steps.map(step => /style_dna_scene\.(\w+)|dream_scene_result\.(\w+)/.exec(step.sql)).filter(Boolean).map(m => m![1] ?? m![2]);
    expect(order).toEqual(["reserve", "staged", "commit", "pending_cleanup", "register", "finish"]);
    expect(h.puts).toHaveLength(2);
    const register = h.steps.find(step => step.sql.includes("register("))!;
    expect(register.values.slice(0, 6)).toEqual([body.requestId, project, scene, asset, original.meta.sha256, 3]);
  });
  it("이미 닫힌 자료는 다시 올리지 않고, 저널 상태(재생·기존·충돌·진행 중·거절)를 그대로 돌려준다", async () => {
    const committed = harness({ reserve: { r_committed: true } });
    expect((await call(committed, input())).status).toBe(201);
    expect(committed.puts).toHaveLength(0);
    const registered = await call(harness({ reserve: { r_state: "registered", r_version_id: version, r_version: "2" } }), input());
    expect([registered.status, registered.body.outcome, registered.body.version]).toEqual([200, "replayed", 2]);
    const existing = await call(harness({ reserve: { r_state: "existing", r_version_id: version, r_version: "1" } }), input());
    expect([existing.status, existing.body.outcome]).toEqual([200, "existing"]);
    expect(await call(harness({ reserve: { r_state: "conflict" } }), input())).toEqual({ status: 409, body: { code: "request_conflict" } });
    const open = v7();
    expect(await call(harness({ reserve: { r_state: "in_progress", r_request: open } }), input())).toEqual({ status: 409, body: { code: "in_progress", requestId: open } });
    expect(await call(harness({ reserve: { r_state: "refused", r_refused: "STAGE_LOCKED" } }), input())).toEqual({ status: 409, body: { code: "stage_locked" } });
  });
  it("register 거절은 저널에 남기고 결과 코드로, 다른 실패는 503(같은 번호 재시도)으로 돌려준다", async () => {
    for (const [code, expected] of [["CONFLICT", "stale_project_revision"], ["PLAN_NOT_APPROVED", "plan_not_approved"],
      ["NOT_FOUND", "not_found"], ["ASSET_NOT_READY", "asset_not_ready"]] as const) {
      const h = harness({ register: () => ({ r_outcome: code, r_version_id: null, r_version: null }) });
      const reply = await call(h, input());
      expect(reply.body).toEqual({ code: expected });
      expect(reply.status).toBe(styleDnaSceneCandidateCodes[expected]);
      expect(h.steps.find(step => step.sql.includes("finish("))?.values.slice(1)).toEqual([null, null, code]);
    }
    const broken = harness({ register: () => { throw new Error("connection reset"); } });
    expect(await call(broken, input())).toEqual({ status: 503, body: { code: "storage_unavailable" } });
    expect(broken.steps.some(step => step.sql.includes("finish("))).toBe(false);
    expect(new SceneResultError("CONFLICT", 409).code).toBe("CONFLICT");
  });
  it("업로드가 확인되지 않으면 자료를 닫지 않고 503을 돌려준다", async () => {
    const h = harness();
    h.storage.put.mockResolvedValueOnce("retry");
    expect(await call(h, input())).toEqual({ status: 503, body: { code: "storage_unavailable" } });
    expect(h.steps.some(step => step.sql.includes("commit("))).toBe(false);
    // The staging write attempt is still recorded, so a write that lands later is cleaned by the next request.
    expect(h.steps.filter(step => step.sql.includes("staged(")).map(step => step.values)).toHaveLength(1);
  });
});
