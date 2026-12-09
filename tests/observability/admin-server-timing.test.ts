// BACKEND-ADMIN-SERVER-TIMING-1209: 관리자 GET 경로 Server-Timing 계측.
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ reply: null as null | (() => unknown) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/server", () => ({
  createSupabaseServer: async () => ({ auth: { getUser: async () => auth.reply!() } }),
}));

const { markVerifiedAdmin, recordTiming, timedConnect, withServerTiming } = await import("@/lib/observability/server-timing");
const { resolveServerAuth } = await import("@/lib/auth/resolve");
const { createAnalysisCredentialStores, readGeminiCredentialKeyRing } = await import("@/lib/reference-analysis/analysis-credential-store");

const owner = "6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const entries = (response: Response) => (response.headers.get("server-timing") ?? "").split(", ").filter(Boolean);
const names = (response: Response) => entries(response).map(item => item.split(";")[0]);

function withAuthEnv<T>(run: () => Promise<T>) {
  const keys = { DREAM_AUTH_MODE: "supabase", NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-test", DREAM_ALLOWED_EMAILS: "owner@example.com" };
  const saved = Object.fromEntries(Object.keys(keys).map(key => [key, process.env[key]]));
  Object.assign(process.env, keys);
  return run().finally(() => {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  });
}

describe("withServerTiming", () => {
  it("adds no header unless the request was verified as an allowed admin", async () => {
    const handler = withServerTiming(async () => { recordTiming("auth", performance.now(), "denied"); return Response.json({ code: "AUTH_REQUIRED" }, { status: 401 }); });
    const response = await handler();
    expect(response.status).toBe(401);
    expect(response.headers.get("server-timing")).toBeNull();
  });

  it("reports instance, boot age, order, recorded phases and app time for a verified admin", async () => {
    const handler = withServerTiming(async (value: number) => {
      recordTiming("auth", performance.now() - 5, "verified");
      markVerifiedAdmin();
      recordTiming("cred-conn", performance.now() - 2, "new");
      return Response.json({ value });
    });
    const first = await handler(1);
    const second = await handler(2);
    expect(await first.json()).toEqual({ value: 1 });
    expect(names(first)).toEqual(["inst", "boot", "n", "auth", "cred-conn", "app"]);
    const [inst, boot, order, authEntry, conn] = entries(first);
    expect(inst).toMatch(/^inst;desc=[0-9a-f]{8}$/);
    expect(boot).toMatch(/^boot;dur=\d+$/);
    expect(authEntry).toMatch(/^auth;dur=\d+\.\d;desc=verified$/);
    expect(conn).toMatch(/^cred-conn;dur=\d+\.\d;desc=new$/);
    expect(entries(second)[0]).toBe(inst);
    expect(Number(entries(second)[2].split("=")[1])).toBe(Number(order.split("=")[1]) + 1);
  });

  it("keeps requests apart, ignores records outside a wrapped route and drops unsafe descriptions", async () => {
    recordTiming("auth", performance.now(), "verified");
    markVerifiedAdmin();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const slow = withServerTiming(async () => { markVerifiedAdmin(); await gate; recordTiming("sdna-tx", performance.now(), "read"); return new Response("a"); });
    const fast = withServerTiming(async () => { recordTiming("auth", performance.now(), "x y;desc=evil"); return new Response("b"); });
    const pending = slow();
    const other = await fast();
    release();
    const done = await pending;
    expect(other.headers.get("server-timing")).toBeNull();
    expect(names(done)).toEqual(["inst", "boot", "n", "sdna-tx", "app"]);
    const unsafe = withServerTiming(async () => { markVerifiedAdmin(); recordTiming("auth", performance.now(), "Bad Desc"); return new Response(""); });
    expect(entries(await unsafe()).find(item => item.startsWith("auth"))).toMatch(/^auth;dur=[\d.]+$/);
  });

  it("caps the number of phases", async () => {
    const handler = withServerTiming(async () => {
      markVerifiedAdmin();
      for (let i = 0; i < 40; i++) recordTiming("cred-tx", performance.now(), "read");
      return new Response("");
    });
    expect(names(await handler()).filter(name => name === "cred-tx")).toHaveLength(24);
  });

  it("copies a response whose headers cannot change", async () => {
    const handler = withServerTiming(async () => { markVerifiedAdmin(); return Response.redirect("https://example.invalid/next", 303); });
    const response = await handler();
    expect([response.status, response.headers.get("location")]).toEqual([303, "https://example.invalid/next"]);
    expect(names(response)).toContain("inst");
  });
});

describe("timedConnect", () => {
  it.each([
    [{ idleCount: 1, waitingCount: 0 }, "reuse"],
    [{ idleCount: 0, waitingCount: 0 }, "new"],
    [{ idleCount: 0, waitingCount: 2 }, "wait"],
    [{ idleCount: 0, waitingCount: 0, totalCount: 1, options: { max: 1 } }, "wait"],
    [{ idleCount: 0, waitingCount: 0, totalCount: 1, options: { max: 2 } }, "new"],
    [{}, "new"],
  ])("labels %o as %s", async (state, label) => {
    const client = {};
    const handler = withServerTiming(async () => {
      markVerifiedAdmin();
      expect(await timedConnect("cred-conn", { ...state, connect: async () => client })).toBe(client);
      return new Response("");
    });
    expect(entries(await handler()).find(item => item.startsWith("cred-conn"))).toMatch(new RegExp(`;desc=${label}$`));
  });

  it("labels a real pg Pool's first queued request as wait once the pool is full (Tester PG17 reproduction)", async () => {
    const { Pool } = await import("pg");
    // 실제 pg-pool 계산(totalCount·idleCount·waitingCount)을 쓰고 연결 객체만 네트워크 없는 대역으로 둔다.
    class OfflineClient extends EventEmitter {
      _queryable = true;
      _ending = false;
      connect(callback?: (error?: Error) => void) { if (callback) { setImmediate(() => callback()); return; } return Promise.resolve(); }
      query() { return Promise.resolve({ rows: [], rowCount: 0 }); }
      end(callback?: () => void) { if (callback) { setImmediate(callback); return; } return Promise.resolve(); }
    }
    const pool = new Pool({ max: 1, Client: OfflineClient as never });
    const held = await pool.connect();
    const request = withServerTiming(async () => {
      markVerifiedAdmin();
      const client = await timedConnect<import("pg").PoolClient>("sdna-conn", pool);
      expect(client).toBe(held);
      client.release();
      return new Response("ok");
    });
    expect([pool.totalCount, pool.idleCount, pool.waitingCount]).toEqual([1, 0, 0]);
    const first = request();
    const second = request();
    expect(pool.waitingCount).toBe(2);
    held.release();
    const queued = await Promise.all([first, second]);
    const after = await request();
    const label = (response: Response) => /sdna-conn;dur=[\d.]+;desc=([a-z]+)/.exec(response.headers.get("server-timing") ?? "")?.[1];
    expect([...queued, after].map(label)).toEqual(["wait", "wait", "reuse"]);
    await pool.end();
  });

  it("records a failed connect and passes the error on", async () => {
    const handler = withServerTiming(async () => {
      markVerifiedAdmin();
      await expect(timedConnect("sdna-conn", { connect: async () => { throw new Error("down"); } })).rejects.toThrow("down");
      return new Response("");
    });
    expect(names(await handler())).toContain("sdna-conn");
  });
});

describe("instrumented server pieces", () => {
  it("records the auth phase from resolveServerAuth and only marks allowed admins", async () => {
    await withAuthEnv(async () => {
      const route = withServerTiming(async () => {
        const result = await resolveServerAuth();
        return Response.json(result, { status: result.kind === "verified" ? 200 : 401 });
      });
      auth.reply = () => ({ data: { user: { id: owner, email: "owner@example.com" } }, error: null });
      const allowed = await route();
      expect(allowed.status).toBe(200);
      expect(entries(allowed).find(item => item.startsWith("auth"))).toMatch(/;desc=verified$/);
      auth.reply = () => ({ data: { user: { id: owner, email: "someone@example.com" } }, error: null });
      const blocked = await route();
      expect(blocked.status).toBe(401);
      expect(blocked.headers.get("server-timing")).toBeNull();
    });
  });

  it("times the credential store connection and transaction without changing results", async () => {
    const client = Object.assign(new EventEmitter(), {
      release: vi.fn(),
      query: vi.fn(async (sql: string) => sql.includes("AS allowed") ? { rows: [{ allowed: true }], rowCount: 1 } : { rows: [], rowCount: 0 }),
    });
    const ring = readGeminiCredentialKeyRing(JSON.stringify({ primary: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64url") } }));
    const { gemini } = createAnalysisCredentialStores({ connect: async () => client, idleCount: 1, waitingCount: 0 } as never, ring);
    const route = withServerTiming(async () => { markVerifiedAdmin(); return Response.json(await gemini.metadata(owner)); });
    const response = await route();
    expect(await response.json()).toEqual([]);
    const items = entries(response);
    expect(items.find(item => item.startsWith("cred-conn"))).toMatch(/;desc=reuse$/);
    expect(items.find(item => item.startsWith("cred-tx"))).toMatch(/;desc=read$/);
    expect(client.release).toHaveBeenCalledWith(false);
  });

  it("wraps exactly the four admin GET routes and leaves writes alone", () => {
    const read = (path: string) => readFileSync(new URL(`../../app/api/admin/${path}/route.ts`, import.meta.url), "utf8");
    expect(read("analysis-credentials")).toMatch(/export const GET = withServerTiming\(handlers\.get\);\s+export const PUT = handlers\.put;/);
    expect(read("style-dna/generation-credentials")).toMatch(/export const GET = withServerTiming\(handlers\.get\);\s+export const PUT = handlers\.put;/);
    expect(read("style-dna")).toMatch(/export const GET = withServerTiming\(styleDnaHttp\.list\);\s+export const POST = styleDnaHttp\.analyze;/);
    expect(read("render-queue")).toMatch(/export const GET = withServerTiming\(function GET/);
    expect(read("render-queue")).toMatch(/export async function POST/);
  });
});
