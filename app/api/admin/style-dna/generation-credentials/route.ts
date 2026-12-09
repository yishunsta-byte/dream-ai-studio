import { createStyleDnaGenerationCredentialHttp } from "@/lib/reference-analysis/style-dna-generation-credential-http";
import { withServerTiming } from "@/lib/observability/server-timing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createStyleDnaGenerationCredentialHttp();
export const GET = withServerTiming(handlers.get);
export const PUT = handlers.put;
