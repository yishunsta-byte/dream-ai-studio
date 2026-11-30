import { styleDnaHttp } from "@/lib/reference-analysis/style-dna-http";
import { styleDnaSceneCandidateHttp } from "@/lib/reference-analysis/style-dna-scene";

export const runtime = "nodejs";
export const maxDuration = 55;
export function POST(request: Request, route: { params: Promise<{ id: string }> }) {
  const url = new URL(request.url);
  const scenePath = /^\/api\/admin\/style-dna\/[^/]+\/tests\/([^/]+)\/scene-candidate$/.exec(url.pathname);
  const testId = scenePath?.[1] ?? url.searchParams.get("sceneCandidateTestId");
  if (testId !== null) {
    return styleDnaSceneCandidateHttp.post(request, {
      params: route.params.then(({ id }) => ({ id, testId })),
    });
  }
  return styleDnaHttp.refine(request, route);
}
