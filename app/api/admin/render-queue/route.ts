import { serveAdminRenderQueue } from "@/lib/services/postgres/admin-render-queue-http";
import { requireApiAuth } from "@/lib/auth/api";
import { devDocsContext, getDevDocs, postDevDocs } from "@/lib/dev-docs/http";
import { withServerTiming } from "@/lib/observability/server-timing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withServerTiming(function GET(request: Request) {
  const context = devDocsContext(request);
  return context ? getDevDocs(context) : serveAdminRenderQueue(request);
});

export async function POST(request: Request) {
  const context = devDocsContext(request);
  if (context) return postDevDocs(request, context);
  return (await requireApiAuth({ scope: "auth-only" })) ?? new Response(null, { status: 405 });
}
