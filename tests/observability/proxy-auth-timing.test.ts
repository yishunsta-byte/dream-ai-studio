// BACKEND-PROXY-AUTH-TIMING-1211: 앞단 로그인 확인 시간을 관리자 Server-Timing에 proxy-auth로 싣는다.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type CookieSetter = (cookies: { name: string; value: string; options?: Record<string, unknown> }[]) => void;
const auth = vi.hoisted(() => ({ user: null as null | { email: string }, refresh: false, delayMs: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, options: { cookies: { setAll: CookieSetter } }) => ({ auth: { getUser: async () => {
    if (auth.delayMs) await new Promise(resolve => setTimeout(resolve, auth.delayMs));
    // 세션 갱신: Supabase가 새 쿠키를 쓰는 경우를 흉내 낸다.
    if (auth.refresh) options.cookies.setAll([{ name: "sb-test-auth-token", value: "refreshed", options: { path: "/", httpOnly: true } }]);
    return { data: { user: auth.user } };
  } } }),
}));

const { proxyAuthTimingHeader, readProxyAuthMs, formatProxyAuthMs } = await import("@/lib/observability/proxy-timing");
const { markVerifiedAdmin, withServerTiming } = await import("@/lib/observability/server-timing");
const { proxy } = await import("@/proxy");

const forwardedHeader = `x-middleware-request-${proxyAuthTimingHeader}`;
const KEYS = ["DREAM_AUTH_MODE", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "DREAM_ALLOWED_EMAILS"] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const key of KEYS) saved[key] = process.env[key];
  Object.assign(process.env, { DREAM_AUTH_MODE: "supabase", NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-test", DREAM_ALLOWED_EMAILS: "owner@example.com" });
  Object.assign(auth, { user: null, refresh: false, delayMs: 0 });
});
afterEach(() => { for (const key of KEYS) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; } });

const call = (path: string, headers: Record<string, string> = {}) =>
  proxy(new NextRequest(new URL(path, "https://studio.test"), { headers }));

describe("앞단 로그인 확인 시간 넘기기", () => {
  it("허용 관리자 요청은 잰 시간을 숫자 머리글로 넘기고, 바깥에서 보낸 값은 덮어쓴다", async () => {
    auth.user = { email: "owner@example.com" };
    auth.delayMs = 20;
    const response = await call("/api/admin/render-queue", { [proxyAuthTimingHeader]: "1.0" });
    const value = response.headers.get(forwardedHeader);
    expect(value).toMatch(/^\d{1,5}\.\d$/);
    expect(Number(value)).toBeGreaterThanOrEqual(15);
    expect(response.headers.get("x-middleware-override-headers")?.split(",")).toContain(proxyAuthTimingHeader);
  });

  it("세션 갱신 쿠키는 다시 만든 응답에도 그대로 실린다", async () => {
    auth.user = { email: "owner@example.com" };
    auth.refresh = true;
    const response = await call("/admin");
    expect(response.cookies.get("sb-test-auth-token")).toMatchObject({ value: "refreshed", path: "/", httpOnly: true });
    expect(response.headers.get(forwardedHeader)).toMatch(/^\d{1,5}\.\d$/);
  });

  it("로그인 안 됨·허용 안 됨·공개 경로에는 시간을 넘기지 않고, 바깥 값도 지운다", async () => {
    const denied = await call("/api/admin/render-queue", { [proxyAuthTimingHeader]: "5.0" });
    expect(denied.status).toBe(401);
    expect(denied.headers.get(forwardedHeader)).toBeNull();
    auth.user = { email: "other@example.com" };
    expect((await call("/api/admin/render-queue")).status).toBe(403);
    auth.user = { email: "owner@example.com" };
    const login = await call("/login", { [proxyAuthTimingHeader]: "5.0" });
    expect(login.headers.get(forwardedHeader)).toBeNull();
    // 공개 경로도 바깥 값을 지운 요청으로 넘긴다(지운 머리글은 덮어쓰기 목록에 들어 있지 않음).
    expect(login.headers.get("x-middleware-override-headers")?.split(",") ?? []).not.toContain(proxyAuthTimingHeader);
  });
});

describe("Server-Timing에 proxy-auth 싣기", () => {
  const handler = withServerTiming(async (_request: Request, verify = true) => {
    if (verify) markVerifiedAdmin();
    return Response.json({ ok: true });
  });
  const timing = (response: Response) => (response.headers.get("server-timing") ?? "").split(", ").filter(Boolean);
  const request = (value?: string) => new Request("https://studio.test/api/admin/render-queue", { headers: value ? { [proxyAuthTimingHeader]: value } : {} });

  it("허용 관리자 응답에는 n 다음에 proxy-auth가 붙는다", async () => {
    const items = timing(await handler(request("123.4")));
    expect(items.map(item => item.split(";")[0])).toEqual(["inst", "boot", "n", "proxy-auth", "app"]);
    expect(items[3]).toBe("proxy-auth;dur=123.4");
  });

  it("머리글이 없거나 모양·범위가 틀리면 싣지 않는다", async () => {
    for (const bad of [undefined, "abc", "12", "12.55", "1e3", "-1.0", "60000.1", "99999.0", "12.0x"]) {
      expect(timing(await handler(request(bad))).some(item => item.startsWith("proxy-auth")), String(bad)).toBe(false);
    }
  });

  it("허용 관리자로 확인되지 않은 응답에는 머리글 자체가 없다", async () => {
    expect((await handler(request("12.0"), false)).headers.get("server-timing")).toBeNull();
  });

  it("읽기·쓰기 함수는 범위를 지킨다", () => {
    expect([formatProxyAuthMs(-3), formatProxyAuthMs(12.345), formatProxyAuthMs(1e9)]).toEqual(["0.0", "12.3", "60000.0"]);
    expect([readProxyAuthMs("0.0"), readProxyAuthMs("60000.0"), readProxyAuthMs(null)]).toEqual([0, 60000, undefined]);
  });
});
