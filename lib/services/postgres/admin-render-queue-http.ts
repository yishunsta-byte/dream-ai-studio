import "server-only";
import { authMode } from "@/lib/auth/config";
import { resolveServerAuth } from "@/lib/auth/resolve";
import { createAppProjectReadRequest } from "@/lib/cloud/project-read-request";
import { adminRenderJobFromHttps, adminRenderQueueNotApproved, adminRenderQueueUnavailable, readAdminRenderQueue } from "./admin-render-queue";
import { selectProjectReadBackend } from "./project-read-backend";
import { getProcessProjectReadPool } from "./project-read-pool";
import { projectReadError, projectReadFailure } from "./project-read-errors";
import type { RenderQueueRead } from "../project-https-read";

const loopback = new Set(["127.0.0.1", "localhost", "[::1]"]);
type HttpsReply = { status: 200; body: RenderQueueRead } | { status: 400 | 401 | 403 | 404 | 503; body: { code: string; error: string } };
type HttpsRead = Readonly<{ renderQueue: () => Promise<HttpsReply> }>;
type Dependencies = Readonly<{ env?: Readonly<Record<string, string | undefined>>; openHttps?: (signal: AbortSignal) => HttpsRead }>;

const openAppHttps = (signal: AbortSignal): HttpsRead => {
  const app = createAppProjectReadRequest({ cookieMode: "route", signal });
  if (app.mode !== "https") return { renderQueue: async () => projectReadFailure(projectReadError("PROJECT_READ_UNAVAILABLE")) };
  return app.open();
};

// ADMIN-RENDER-QUEUE-HTTPS-CANDIDATE-1208: with the project HTTPS read profile selected, read the
// caller's bounded render queue through project_read.render_queue. Every other setting keeps the
// existing loopback-only synthetic database read.
async function serveHttpsRenderQueue(request: Request, open: (signal: AbortSignal) => HttpsRead) {
  const reply = await open(request.signal).renderQueue();
  if (reply.status !== 200) {
    const auth = reply.body.code.startsWith("AUTH_");
    const failure = auth ? { status: reply.status, body: { code: reply.body.code, error: reply.body.error } } : adminRenderQueueUnavailable();
    return Response.json(failure.body, { status: failure.status, headers: auth ? { "cache-control": "no-store" } : { "cache-control": "private, no-store" } });
  }
  if (!reply.body.approved) {
    const denied = adminRenderQueueNotApproved();
    return Response.json(denied.body, { status: denied.status, headers: denied.headers });
  }
  return Response.json({ jobs: reply.body.jobs.map(adminRenderJobFromHttps) }, { status: 200, headers: { "cache-control": "private, no-store" } });
}

export async function serveAdminRenderQueue(request: Request, dependencies: Dependencies = {}) {
  const env = dependencies.env ?? process.env;
  if (env.DREAM_PROJECT_READ_BACKEND === "supabase-https")
    return serveHttpsRenderQueue(request, dependencies.openHttps ?? openAppHttps);
  const result = await readAdminRenderQueue({
    resolveAuth: resolveServerAuth,
    getPool: () => {
      if (env.VERCEL || env.NODE_ENV === "production" || !loopback.has(new URL(request.url).hostname)) {
        throw projectReadError("PROJECT_READ_UNAVAILABLE");
      }
      const backend = selectProjectReadBackend(env, authMode(env));
      if (backend.backend !== "postgres") throw projectReadError("PROJECT_READ_UNAVAILABLE");
      const target = new URL(backend.connectionString);
      if (!loopback.has(target.hostname) || !/^\/dream_test_[a-z0-9_]+$/.test(target.pathname)) {
        throw projectReadError("PROJECT_READ_UNAVAILABLE");
      }
      return getProcessProjectReadPool(backend.connectionString);
    },
  });
  const denied = "code" in result.body && result.body.code.startsWith("AUTH_");
  return Response.json(result.body, { status: result.status, headers: denied ? { "cache-control": "no-store" } : result.headers });
}
