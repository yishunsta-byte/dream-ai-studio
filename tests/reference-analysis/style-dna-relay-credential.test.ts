// BACKEND-FAL-REPLICATE-1210: fal·Replicate 생성 키(공급자별 키 규칙, 등록·조회·암호화 왕복).
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  acceptsStyleDnaGenerationKeyFor, styleDnaGenerationCredentialPath, styleDnaGenerationKeyCharactersFor,
} from "@/lib/reference-analysis/style-dna-generation-credential-contract";

vi.mock("server-only", () => ({}));
const { createStyleDnaGenerationCredentialHttp } = await import("@/lib/reference-analysis/style-dna-generation-credential-http");
const { createAnalysisCredentialStores, openKey, keyFor, readGeminiCredentialKeyRing } = await import("@/lib/reference-analysis/analysis-credential-store");

// 합성 키(형식만 흉내). fal은 "<키 ID>:<비밀값>", Replicate는 r8_ 토큰.
const falKey = "0f3c2a1e-9b7d-4c55-8e21-6a0b9c8d7e6f:0123456789abcdef0123456789abcdef";
const replicateKey = "r8_SyntheticReplicateToken0123456789abcd";
const owner = "10000000-0000-4000-8000-000000000001";
const origin = "https://studio.example.invalid";
const updatedAt = "2026-12-10T00:00:00.000Z";

describe("공급자별 키 규칙", () => {
  it("fal은 한 값 키와 콜론 하나인 키를 받고, 콜론 둘·빈 쪽·공백은 거절한다", () => {
    expect(acceptsStyleDnaGenerationKeyFor("fal", falKey)).toBe(true);
    // 공식 문서는 FAL_KEY를 한 값으로만 설명한다(2026-12-12): 콜론 없는 키도 받아야 한다.
    expect(acceptsStyleDnaGenerationKeyFor("fal", falKey.replace(":", ""))).toBe(true);
    for (const bad of [`${falKey}:x`, `:${falKey.split(":")[1]}`, `${falKey.split(":")[0]}:`, `${falKey} `, `${falKey}\n`,
      `${falKey}=`, "short:key", `${"a".repeat(200)}:${"b".repeat(60)}`]) expect(acceptsStyleDnaGenerationKeyFor("fal", bad), bad.slice(0, 12)).toBe(false);
  });

  it("다른 공급자는 예전 공통 규칙 그대로라 콜론을 거절한다", () => {
    for (const provider of ["byteplus", "bfl", "openai", "replicate"] as const) {
      expect(acceptsStyleDnaGenerationKeyFor(provider, falKey)).toBe(false);
      expect(styleDnaGenerationKeyCharactersFor(provider)(falKey)).toBe(false);
    }
    expect(acceptsStyleDnaGenerationKeyFor("replicate", replicateKey)).toBe(true);
    expect(styleDnaGenerationKeyCharactersFor("fal")(falKey)).toBe(true);
    expect(styleDnaGenerationKeyCharactersFor("fal")(`${falKey}\n`)).toBe(false);
  });
});

describe("등록 경로", () => {
  const put = (body: unknown) => new Request(origin + styleDnaGenerationCredentialPath, {
    method: "PUT", headers: { origin, host: "studio.example.invalid", "content-type": "application/json" }, body: JSON.stringify(body) });
  function setup(saved: Record<string, number> = {}) {
    const store = {
      metadata: vi.fn(async () => Object.fromEntries(Object.entries(saved).map(([provider, version]) => [provider, { version, updatedAt }]))),
      write: vi.fn(async (_owner: string, provider: string, _key: string, expected: number) => {
        if ((saved[provider] ?? 0) !== expected) return "stale" as const;
        saved[provider] = expected + 1;
        return { version: expected + 1, updatedAt };
      }),
    };
    const http = createStyleDnaGenerationCredentialHttp({ store: () => store as never, env: { DREAM_SITE_URL: origin },
      authenticate: async () => ({ kind: "verified", userId: owner, email: "admin@example.invalid" }) } as never);
    return { http, store };
  }

  it("키가 없는 계정의 조회에는 fal·replicate 칸이 없다(옛 화면의 엄격 검사가 깨지지 않음)", async () => {
    const { http } = setup({ byteplus: 2 });
    const body = await (await http.get()).json();
    expect(Object.keys(body.providers)).toEqual(["byteplus", "bfl", "openai"]);
  });

  it("fal·replicate를 공급자별 규칙으로 등록하고, 등록한 칸만 조회에 실린다", async () => {
    const { http, store } = setup();
    expect((await http.put(put({ provider: "fal", expectedVersion: 0, apiKey: `${falKey}:x` }))).status).toBe(422);
    expect((await http.put(put({ provider: "replicate", expectedVersion: 0, apiKey: falKey }))).status).toBe(422);
    expect(store.write).not.toHaveBeenCalled();
    const fal = await http.put(put({ provider: "fal", expectedVersion: 0, apiKey: falKey }));
    expect([fal.status, await fal.json()]).toEqual([200, { provider: "fal", setting: { configured: true, version: 1, updatedAt } }]);
    const body = await (await http.get()).json();
    expect(Object.keys(body.providers)).toEqual(["byteplus", "bfl", "openai", "fal"]);
    expect(body.providers.fal).toEqual({ configured: true, version: 1, updatedAt });
    expect((await http.put(put({ provider: "replicate", expectedVersion: 0, apiKey: replicateKey }))).status).toBe(200);
    expect(Object.keys((await (await http.get()).json()).providers)).toEqual(["byteplus", "bfl", "openai", "fal", "replicate"]);
  });
});

describe("암호화 저장소", () => {
  it("fal 키(콜론 포함)를 봉인하고 같은 키로 다시 연다", async () => {
    const ring = readGeminiCredentialKeyRing(JSON.stringify({ primary: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64url") } }));
    const rows = new Map<string, Record<string, unknown>>();
    const client = Object.assign(new EventEmitter(), {
      release: vi.fn(),
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        if (sql.includes("AS allowed")) return { rows: [{ allowed: true }], rowCount: 1 };
        if (sql.startsWith("INSERT")) {
          const [, provider, version, key_id, nonce, ciphertext, tag] = params as [string, string, number, string, Buffer, Buffer, Buffer];
          const row = { provider, version, key_id, nonce, ciphertext, tag, updated_at: new Date(updatedAt) };
          rows.set(provider, row);
          return { rows: [row], rowCount: 1 };
        }
        if (sql.startsWith("SELECT provider") || (sql.startsWith("SELECT") && sql.includes("ciphertext"))) {
          const row = rows.get(params[1] as string);
          return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
        }
        return { rows: [], rowCount: 0 };
      }),
    });
    const { generators } = createAnalysisCredentialStores({ connect: async () => client } as never, ring);
    expect(await generators.write(owner, "fal", falKey, 0)).toEqual({ version: 1, updatedAt });
    expect(rows.get("fal")!.ciphertext).not.toEqual(Buffer.from(falKey));
    expect(await generators.open(owner, "fal")).toEqual({ version: 1, updatedAt, apiKey: falKey });
    // 같은 봉인을 다른 공급자 이름으로 열면 인증 데이터가 달라 열리지 않는다.
    rows.set("replicate", { ...rows.get("fal")!, provider: "replicate" });
    await expect(generators.open(owner, "replicate")).rejects.toThrow();
    // 길이 한도 인자: 기본 256바이트를 넘는 암호문은 거절하고, 상한을 넘기면 검사는 통과한다(형식 검사는 따로).
    const long = { nonce: Buffer.alloc(12), ciphertext: Buffer.alloc(300), tag: Buffer.alloc(16) };
    expect(() => openKey(long, keyFor(ring, "k1"), Buffer.from("x"))).toThrow("Analysis credential store unavailable");
    expect(() => openKey(long, keyFor(ring, "k1"), Buffer.from("x"), undefined, 2048)).toThrow(/auth|Unsupported state/i);
  });
});

describe("중계 모델 ID 공용 상수", () => {
  it("어댑터가 쓰는 값과 공용 계약 값이 같다(화면 대조용)", async () => {
    const { styleDnaRelayModelIds } = await import("@/lib/reference-analysis/style-dna-contract");
    const { falRoutes } = await import("@/lib/reference-analysis/style-dna-fal-provider");
    const { replicateModel } = await import("@/lib/reference-analysis/style-dna-replicate-provider");
    expect(styleDnaRelayModelIds).toEqual({
      fal: { "seedream-5.5": "bytedance/seedream/v5.5/text-to-image", "flux-2-pro": "fal-ai/flux-2-pro" },
      replicate: { "flux-2-pro": "black-forest-labs/flux-2-pro" } });
    expect([falRoutes["seedream-5.5"].modelId, falRoutes["flux-2-pro"].modelId, replicateModel])
      .toEqual(["bytedance/seedream/v5.5/text-to-image", "fal-ai/flux-2-pro", "black-forest-labs/flux-2-pro"]);
  });
});
