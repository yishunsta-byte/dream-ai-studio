import { createServerClient } from "@supabase/ssr";
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";

// BACKEND-IDLE-ROUTE-AUTH-1214: 실제 @supabase/ssr·auth-js의 getClaims가 운영과 같은 ES256 토큰을
// 인증 서버(/auth/v1/user) 없이 검사하는지, 공개 열쇠를 클라이언트끼리 함께 보관하는지 확인한다(합성 열쇠·합성 주소만 사용).
const url = "https://abcdefghijklmnopqrst.supabase.co";
const b64 = (value: unknown) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const keyPair = () => generateKeyPairSync("ec", { namedCurve: "P-256" });
const signing = keyPair();
const jwk = { ...signing.publicKey.export({ format: "jwk" }), kid: "synthetic-kid", alg: "ES256", use: "sig" };

function token(payload: Record<string, unknown>, key: KeyObject = signing.privateKey, kid = "synthetic-kid") {
  const body = `${b64({ alg: "ES256", typ: "JWT", kid })}.${b64(payload)}`;
  return `${body}.${sign("sha256", Buffer.from(body), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

function client(access: string, calls: string[]) {
  const now = Math.floor(Date.now() / 1000);
  const session = { access_token: access, refresh_token: "synthetic", expires_at: now + 3600, expires_in: 3600, token_type: "bearer",
    user: { id: "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b" } };
  return createServerClient(url, "anon-test", {
    cookies: { getAll: () => [{ name: "sb-abcdefghijklmnopqrst-auth-token", value: `base64-${b64(session)}` }], setAll: () => {} },
    global: { fetch: async (input: RequestInfo | URL) => {
      const path = new URL(String(input instanceof Request ? input.url : input)).pathname;
      calls.push(path);
      if (path === "/auth/v1/.well-known/jwks.json") return Response.json({ keys: [jwk] });
      return Response.json({ code: 401, msg: "synthetic auth server refuses" }, { status: 401 });
    } },
  });
}

const claims = () => {
  const now = Math.floor(Date.now() / 1000);
  return { sub: "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b", email: "owner@example.com", role: "authenticated", aud: "authenticated",
    iss: `${url}/auth/v1`, iat: now, exp: now + 3600 };
};

describe("실제 라이브러리 getClaims(ES256)", () => {
  it("맞는 서명은 인증 서버 없이 통과하고, 공개 열쇠는 두 번째 클라이언트가 다시 가져오지 않는다", async () => {
    const calls: string[] = [];
    const first = await client(token(claims()), calls).auth.getClaims();
    expect(first.error).toBeNull();
    expect(first.data?.claims).toMatchObject({ email: "owner@example.com", role: "authenticated" });
    const second = await client(token(claims()), calls).auth.getClaims();
    expect(second.error).toBeNull();
    expect(calls).toEqual(["/auth/v1/.well-known/jwks.json"]);
  });

  it.each([
    ["다른 열쇠로 서명", () => token(claims(), keyPair().privateKey)],
    ["본문을 바꿔치기", () => { const [h, , s] = token(claims()).split("."); return `${h}.${b64({ ...claims(), email: "x@example.com" })}.${s}`; }],
    ["만료", () => token({ ...claims(), exp: Math.floor(Date.now() / 1000) - 10 })],
  ])("%s → 오류, 값 없음", async (_name, make) => {
    const calls: string[] = [];
    const result = await client(make(), calls).auth.getClaims();
    expect(result.data).toBeNull();
    expect(result.error).not.toBeNull();
    expect(calls).not.toContain("/auth/v1/user");
  });
});
