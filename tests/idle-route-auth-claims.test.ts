import { beforeEach, describe, expect, it, vi } from "vitest";

// BACKEND-IDLE-ROUTE-AUTH-1214(주인님 B안): proxy 표시가 있는 관리자 읽기만 getClaims, 나머지는 getUser 그대로.
const state = vi.hoisted(() => ({
  header: null as null | string,
  headersThrow: false,
  user: 0,
  claims: 0,
  userReply: null as null | (() => unknown),
  claimsReply: null as null | (() => unknown),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => {
    if (state.headersThrow) throw new Error("outside request scope");
    return new Headers(state.header === null ? {} : { "x-dream-admin-read-claims": state.header });
  },
}));
vi.mock("@/lib/auth/server", () => ({
  createSupabaseServer: async () => ({
    auth: {
      getUser: async () => { state.user++; return state.userReply ? state.userReply() : { data: { user: null }, error: null }; },
      getClaims: async () => { state.claims++; return state.claimsReply ? state.claimsReply() : { data: null, error: null }; },
    },
  }),
}));

const UID = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const claims = (payload: Record<string, unknown> | null, error: unknown = null) => () =>
  ({ data: payload && { claims: payload, header: { alg: "ES256" }, signature: new Uint8Array() }, error });
const owner = { sub: UID.toUpperCase(), email: "owner@example.com", role: "authenticated" };

beforeEach(() => {
  vi.stubEnv("DREAM_AUTH_MODE", "supabase");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test");
  vi.stubEnv("DREAM_ALLOWED_EMAILS", "Owner@Example.com");
  Object.assign(state, { header: null, headersThrow: false, user: 0, claims: 0, userReply: null, claimsReply: null });
});
async function resolve() { return (await import("@/lib/auth/resolve")).resolveServerAuth(); }

describe("경로 인증 확인 방식 고르기", () => {
  it("표시 1이면 getClaims 1번, getUser 0번으로 verified", async () => {
    state.header = "1"; state.claimsReply = claims(owner);
    expect(await resolve()).toEqual({ kind: "verified", userId: UID, email: "owner@example.com" });
    expect([state.claims, state.user]).toEqual([1, 0]);
  });
  it.each([["표시 없음", null, false], ["다른 값", "true", false], ["머리글 읽기 실패", "1", true]] as const)(
    "%s이면 getUser 그대로", async (_name, header, headersThrow) => {
      Object.assign(state, { header, headersThrow, userReply: () => ({ data: { user: { id: UID, email: "owner@example.com" } }, error: null }) });
      expect((await resolve()).kind).toBe("verified");
      expect([state.claims, state.user]).toEqual([0, 1]);
    });
});

describe("getClaims 판정은 getUser와 같은 규칙", () => {
  it.each([
    ["세션 없음", claims(null), 401, "AUTH_REQUIRED"],
    ["서명 불일치·만료", claims(null, { status: 400, name: "AuthInvalidJwtError" }), 401, "AUTH_REQUIRED"],
    ["값과 오류가 같이 옴", claims(owner, { status: 403, name: "AuthApiError" }), 401, "AUTH_REQUIRED"],
    ["로그인 사용자 토큰 아님(role anon)", claims({ ...owner, role: "anon" }), 401, "AUTH_REQUIRED"],
    ["role 없음", claims({ sub: UID, email: "owner@example.com" }), 401, "AUTH_REQUIRED"],
    ["열쇠 서버 5xx", claims(null, { status: 502, name: "AuthApiError" }), 503, "AUTH_UNAVAILABLE"],
    ["재시도 가능 네트워크 오류", claims(null, { name: "AuthRetryableFetchError" }), 503, "AUTH_UNAVAILABLE"],
    ["허용 밖 이메일", claims({ ...owner, email: "stranger@example.com" }), 403, "AUTH_FORBIDDEN"],
    ["이메일 없음", claims({ sub: UID, role: "authenticated" }), 403, "AUTH_FORBIDDEN"],
    ["허용 계정의 잘못된 sub", claims({ ...owner, sub: "not-a-uuid" }), 503, "AUTH_UNAVAILABLE"],
    ["getClaims 예외", () => { throw new Error("network"); }, 503, "AUTH_UNAVAILABLE"],
  ] as const)("%s → %i %s", async (_name, reply, status, code) => {
    state.header = "1"; state.claimsReply = reply as () => unknown;
    expect(await resolve()).toEqual({ kind: "denied", status, code });
    expect([state.claims, state.user]).toEqual([1, 0]);
  });
});

describe("허용 목록", () => {
  it("부작용 없는 다섯 경로의 GET·HEAD만 맞는다", async () => {
    const { isAdminReadClaimsRequest } = await import("@/lib/auth/config");
    for (const path of ["/api/admin/analysis-credentials", "/api/admin/style-dna", "/api/admin/style-dna/generation-credentials",
      "/api/admin/style-dna/engine-credentials", "/api/admin/youtube-credentials"]) {
      expect(isAdminReadClaimsRequest("GET", path)).toBe(true);
      expect(isAdminReadClaimsRequest("HEAD", path)).toBe(true);
      for (const method of ["PUT", "POST", "DELETE", "PATCH", "OPTIONS", "get"]) expect(isAdminReadClaimsRequest(method, path)).toBe(false);
    }
    for (const path of ["/api/admin/shorts-vault/projects", "/api/admin/shorts-vault/projects/abc", "/api/admin/shorts-vault/prompts",
      "/api/admin/render-queue", "/api/admin/style-dna/abc", "/api/admin/style-dna/abc/media/x", "/api/admin/style-dna/abc/test-image",
      "/api/admin/style-dna/", "/api/admin/Style-DNA", "/api/admin/audio-uploads/abc", "/api/admin/devkit/sites", "/api/admin/publications",
      "/api/admin", "/admin/style-dna", "/api/projects"]) {
      expect(isAdminReadClaimsRequest("GET", path)).toBe(false);
    }
  });
});
