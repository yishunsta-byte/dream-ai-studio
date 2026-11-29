import { styleDnaSceneCandidateHttp } from "@/lib/reference-analysis/style-dna-scene";

export const runtime = "nodejs";
export const maxDuration = 55;
// P2-02 A2: a kept Style DNA test image becomes a shorts scene result candidate (see lib/reference-analysis/style-dna-scene.ts).
export function POST(request: Request, route: { params: Promise<{ id: string; testId: string }> }) {
  return styleDnaSceneCandidateHttp.post(request, route);
}
