import { createGeminiCredentialHttp } from "@/lib/reference-analysis/analysis-credential-http";
import { withServerTiming } from "@/lib/observability/server-timing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const handlers = createGeminiCredentialHttp();
export const GET = withServerTiming(handlers.get);
export const PUT = handlers.put;
