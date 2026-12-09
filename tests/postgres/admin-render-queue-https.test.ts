// ADMIN-RENDER-QUEUE-HTTPS-CANDIDATE-1208: bounded render queue over the project HTTPS read profile.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createProjectHttpsReadRequest } from "../../lib/services/project-https-read";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/resolve", () => ({ resolveServerAuth: vi.fn() }));
vi.mock("@/lib/cloud/project-read-request", () => ({ createAppProjectReadRequest: vi.fn() }));
vi.mock("../../lib/services/postgres/project-read-pool", () => ({ getProcessProjectReadPool: vi.fn() }));

const { serveAdminRenderQueue } = await import("../../lib/services/postgres/admin-render-queue-http");
const { resolveServerAuth } = await import("@/lib/auth/resolve");
const { createAppProjectReadRequest } = await import("@/lib/cloud/project-read-request");

const ref = "abcdefghijklmnopqrst";
const origin = `https://${ref}.supabase.co`;
const profile = "project_read";
const publicKey = "sb_publishable_synthetic_test_client_key";
const userId = "10000000-0000-4000-8000-000000000001";
const email = "owner@example.invalid";
const auth = { kind: "verified", userId, email } as const;
const uuid = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const projectId = "30000000-0000-4000-8000-000000000001";
const at = (n: number) => new Date(Date.UTC(2026, 0, 2) - n * 1000).toISOString();
const job = (n: number, overrides: object = {}) => ({ jobId: uuid(n), projectId, projectTitle: "Owner’s project", status: "running",
  createdAt: at(n), updatedAt: at(n), finishedAt: null, ...overrides });
const jobs = (count: number) => Array.from({ length: count }, (_, n) => job(n));

const jwt = (claims: object) => `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
const token = () => jwt({ sub: userId, aud: "authenticated", role: "authenticated", iss: `${origin}/auth/v1`, exp: 9999999999 });
const data = (value: unknown, range = "0-0/1", contentProfile = profile) => Response.json(value, {
  headers: { "content-range": range, "content-profile": contentProfile },
});

function setup(response: Response) {
  const fetcher = vi.fn<typeof fetch>();
  let first = true;
  fetcher.mockImplementation(async () => {
    if (first) { first = false; return Response.json({ id: userId, email }); }
    return response;
  });
  const request = createProjectHttpsReadRequest({ project: { ref, origin, profile, publicKey },
    resolveAccess: async () => ({ auth, accessToken: token() }), fetcher });
  return { fetcher, request };
}

describe("project HTTPS render queue read", () => {
  it("reads one fixed row from project_read.render_queue with the bound token and profile", async () => {
    const { fetcher, request } = setup(data([{ approved: true, jobs: jobs(50) }]));
    const reply = await request.renderQueue();
    expect(reply).toEqual({ status: 200, headers: { "cache-control": "no-store" }, body: { approved: true, jobs: jobs(50) } });
    const [, [input, init]] = fetcher.mock.calls;
    const url = input as URL;
    expect(url.origin + url.pathname).toBe(`${origin}/rest/v1/render_queue`);
    expect([...url.searchParams]).toEqual([["select", "approved,jobs"]]);
    const headers = new Headers(init?.headers);
    expect(headers.get("accept-profile")).toBe(profile);
    expect(headers.get("authorization")).toBe(`Bearer ${token()}`);
    expect(init).toMatchObject({ method: "GET", redirect: "error", credentials: "omit" });
  });

  it("keeps an approved empty queue apart from an unapproved caller", async () => {
    expect((await setup(data([{ approved: true, jobs: [] }])).request.renderQueue()).body).toEqual({ approved: true, jobs: [] });
    expect((await setup(data([{ approved: false, jobs: [] }])).request.renderQueue()).body).toEqual({ approved: false, jobs: [] });
  });

  it.each([
    ["over the 50 job bound", [{ approved: true, jobs: jobs(51) }], "0-0/1"],
    ["no row", [], "*/0"],
    ["two rows", [{ approved: true, jobs: [] }, { approved: true, jobs: [] }], "0-1/2"],
    ["a partial range", [{ approved: true, jobs: [] }], "0-0/2"],
    ["an extra row field", [{ approved: true, jobs: [], ownerId: userId }], "0-0/1"],
    ["an extra job field", [{ approved: true, jobs: [{ ...job(0), kind: "render" }] }], "0-0/1"],
    ["an unknown status", [{ approved: true, jobs: [job(0, { status: "paused" })] }], "0-0/1"],
    ["a bad job id", [{ approved: true, jobs: [job(0, { jobId: "x" })] }], "0-0/1"],
    ["a duplicate job", [{ approved: true, jobs: [job(0), job(0)] }], "0-0/1"],
    ["a rising created time", [{ approved: true, jobs: [job(2), job(1)] }], "0-0/1"],
    ["jobs for an unapproved caller", [{ approved: false, jobs: [job(0)] }], "0-0/1"],
    ["a missing approval flag", [{ jobs: [] }], "0-0/1"],
  ])("rejects %s", async (_, rows, range) => {
    const reply = await setup(data(rows, range)).request.renderQueue();
    expect(reply).toMatchObject({ status: 503, body: { code: "PROJECT_READ_UNAVAILABLE" } });
  });

  it("rejects another content profile", async () => {
    const reply = await setup(data([{ approved: true, jobs: [] }], "0-0/1", "public")).request.renderQueue();
    expect(reply).toMatchObject({ status: 503, body: { code: "PROJECT_READ_UNAVAILABLE" } });
  });

  it("marks Server-Timing only after the cookie session and the token owner check both pass", async () => {
    const { withServerTiming } = await import("../../lib/observability/server-timing");
    const timed = (request: ReturnType<typeof setup>["request"]) => withServerTiming(async () => {
      const reply = await request.renderQueue();
      return Response.json(reply.body, { status: reply.status === 200 && !reply.body.approved ? 403 : reply.status });
    })();
    const approved = await timed(setup(data([{ approved: true, jobs: [] }])).request);
    expect(approved.status).toBe(200);
    expect(approved.headers.get("server-timing")).toMatch(/(^|, )auth;dur=[\d.]+;desc=verified(, |$)/);
    const unapproved = await timed(setup(data([{ approved: false, jobs: [] }])).request);
    expect(unapproved.status).toBe(403);
    expect(unapproved.headers.get("server-timing")).toMatch(/auth;dur=[\d.]+;desc=verified/);
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ msg: "bad" }, { status: 401 }));
    const rejected = createProjectHttpsReadRequest({ project: { ref, origin, profile, publicKey },
      resolveAccess: async () => ({ auth, accessToken: token() }), fetcher });
    const anonymous = await timed(rejected);
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("server-timing")).toBeNull();
    const signedOut = createProjectHttpsReadRequest({ project: { ref, origin, profile, publicKey },
      resolveAccess: async () => ({ auth: { kind: "denied", status: 401, code: "AUTH_REQUIRED" } }), fetcher });
    expect((await timed(signedOut)).headers.get("server-timing")).toBeNull();
  });

  it("allows equal millisecond text in the stored order", async () => {
    const tie = [job(1, { jobId: uuid(9) }), job(1, { jobId: uuid(3) })];
    expect((await setup(data([{ approved: true, jobs: tie }])).request.renderQueue()).status).toBe(200);
  });
});

describe("admin render queue HTTP selection", () => {
  const https = { DREAM_PROJECT_READ_BACKEND: "supabase-https", VERCEL: "1", NODE_ENV: "production" };
  const serve = (reply: unknown, env: Record<string, string> = https) => serveAdminRenderQueue(
    new Request("https://dream.example.invalid/api/admin/render-queue"),
    { env, openHttps: () => ({ renderQueue: async () => reply as never }) });

  it("returns the existing payload with server status labels for an approved caller", async () => {
    const response = await serve({ status: 200, body: { approved: true, jobs: [job(0, { status: "failed", finishedAt: at(0) })] } });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ jobs: [{ jobId: uuid(0), projectId, projectTitle: "Owner’s project", status: "failed",
      statusLabel: "실패", createdAt: at(0), updatedAt: at(0), finishedAt: at(0) }] });
  });

  it("answers an approved empty queue with 200 and an unapproved caller with 403", async () => {
    const empty = await serve({ status: 200, body: { approved: true, jobs: [] } });
    expect([empty.status, await empty.json()]).toEqual([200, { jobs: [] }]);
    const blocked = await serve({ status: 200, body: { approved: false, jobs: [] } });
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).code).toBe("PROJECT_READ_NOT_APPROVED");
  });

  it("passes Auth failures through and hides read failures behind the queue code", async () => {
    const login = await serve({ status: 401, body: { code: "AUTH_REQUIRED", error: "login" } });
    expect([login.status, (await login.json()).code, login.headers.get("cache-control")]).toEqual([401, "AUTH_REQUIRED", "no-store"]);
    const forbidden = await serve({ status: 403, body: { code: "AUTH_FORBIDDEN", error: "no" } });
    expect([forbidden.status, (await forbidden.json()).code]).toEqual([403, "AUTH_FORBIDDEN"]);
    const broken = await serve({ status: 503, body: { code: "PROJECT_READ_UNAVAILABLE", error: "x" } });
    expect([broken.status, (await broken.json()).code]).toEqual([503, "ADMIN_RENDER_QUEUE_UNAVAILABLE"]);
  });

  it("falls back to an unavailable read when the app is not in HTTPS mode", async () => {
    vi.mocked(createAppProjectReadRequest).mockReturnValueOnce({ mode: "legacy", open: vi.fn() } as never);
    const response = await serveAdminRenderQueue(new Request("https://dream.example.invalid/api/admin/render-queue"), { env: https });
    expect([response.status, (await response.json()).code]).toEqual([503, "ADMIN_RENDER_QUEUE_UNAVAILABLE"]);
  });

  it("keeps the loopback-only database read for every other setting", async () => {
    vi.mocked(resolveServerAuth).mockResolvedValue({ kind: "verified", userId, email } as never);
    for (const env of [{ VERCEL: "1" }, { NODE_ENV: "production" }, { DREAM_PROJECT_READ_BACKEND: "postgres" }]) {
      const response = await serveAdminRenderQueue(new Request("https://dream.example.invalid/api/admin/render-queue"), { env });
      expect([response.status, (await response.json()).code]).toEqual([503, "ADMIN_RENDER_QUEUE_UNAVAILABLE"]);
    }
  });

  it("ships an install that cannot widen the view beyond the v1 policies", () => {
    const sql = readFileSync(new URL("../../lib/db/postgres/project-https-read/0002_render_queue_install.sql", import.meta.url), "utf8");
    expect(sql).toMatch(/CREATE VIEW project_read\.render_queue WITH \(security_invoker = true\)/);
    expect(sql).toMatch(/LIMIT 50\b/);
    expect(sql).toMatch(/ORDER BY j\.created_at DESC, j\.id DESC/);
    expect(sql).toMatch(/j\.kind IN \('render-prepare','render'\)/);
    expect(sql).not.toMatch(/owner_id|SECURITY DEFINER|security_invoker\s*=\s*false/i);
    expect(sql).toMatch(/GRANT SELECT \(id,kind,created_at,updated_at,finished_at\) ON dream\.jobs TO authenticated;/);
  });
});
