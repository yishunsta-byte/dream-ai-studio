import { z } from "zod";
import { supportsManagedProduction } from "@/components/cloud/managed-scene-requests";

// P2-02 A2 '장면 후보로 등록'(시험 결과 → 비공개 자료 → 장면 후보 버전).
// Backend 확정 DTO(assignments-20261128/p2-02-a2-scene/report.md '확정 DTO / 결과 코드', Master msg_ed000aa685e9)를 따른다.
// - POST /api/admin/style-dna/{recordId}/tests/{testId}/scene-candidate  {requestId, authorized:true, projectId, projectRevision, sceneId}
// - 같은 요청 번호로 다시 보내면 서버가 처리한 결과를 replayed로 돌려준다. 같은 시험·장면은 새 번호여도 existing(기존 버전).
// - 등록은 요금이 나가지 않지만, 결과를 모르는 요청이 있는 동안에는 새 번호로 보내지 않는다(새 번호는 새 버전을 만들 수 있음).
export const sceneCandidatePath = (recordId: string, testId: string) =>
  `/api/admin/style-dna/${encodeURIComponent(recordId)}/tests/${encodeURIComponent(testId)}/scene-candidate`;
export const projectsPath = "/api/projects";

const project = z.object({ id: z.string().min(1).max(64), title: z.string().max(300), menuId: z.string().max(80), menuLabel: z.string().max(120).optional() });
export type CandidateProject = z.infer<typeof project>;
export type ProjectsRead = { kind: "ok"; projects: CandidateProject[] } | { kind: "login" } | { kind: "failed" };
/** 장면 제작(관리형)을 쓰는 프로젝트만 후보로 보인다. */
export function classifyProjects(status: number, body: unknown): ProjectsRead {
  if (status === 401) return { kind: "login" };
  if (status !== 200) return { kind: "failed" };
  const parsed = z.array(project).max(500).safeParse(body);
  return parsed.success ? { kind: "ok", projects: parsed.data.filter(item => supportsManagedProduction(item.menuId)) } : { kind: "failed" };
}

const reply = z.object({ requestId: z.uuid(), recordId: z.string().min(1), testId: z.string().min(1), projectId: z.uuid(), sceneId: z.uuid(),
  assetId: z.uuid(), versionId: z.uuid(), version: z.number().int().positive(), outcome: z.enum(["created", "replayed", "existing"]) });
export type CandidateReply = z.infer<typeof reply>;
export type CandidateBody = Readonly<{ requestId: string; authorized: true; projectId: string; projectRevision: number; sceneId: string }>;
export const candidateCodes = ["not_found", "forbidden", "original_missing", "stale_project_revision", "request_conflict", "stage_locked",
  "plan_not_approved", "asset_not_ready", "conflict", "invalid_input"] as const;
export type CandidateCode = typeof candidateCodes[number];
/** in_progress: 같은 시험·장면에 아직 열린 등록이 있다(쓰기 없음). requestId는 그 열린 요청의 번호(형식이 틀리면 null). */
export type CandidateOutcome = { kind: "ok"; value: CandidateReply } | { kind: "login" } | { kind: "rejected"; code: CandidateCode }
  | { kind: "in_progress"; requestId: string | null } | { kind: "unknown" };

const codeOf = (body: unknown) => body && typeof body === "object" && "code" in body && typeof body.code === "string" ? body.code : "";
const conflictCodes: ReadonlySet<string> = new Set(["original_missing", "stale_project_revision", "request_conflict", "stage_locked", "plan_not_approved", "asset_not_ready"]);
const lower = (value: string) => value.toLowerCase();
/**
 * 응답 판정. 거절(4xx)은 쓰기가 없었다는 뜻이라 새로 고를 수 있다.
 * 성공 본문의 번호(요청·기록·시험·프로젝트·장면)가 보낸 것과 하나라도 다르면 채택하지 않고 unknown으로 둔다.
 * 5xx·형식이 맞지 않는 성공·연결 끊김도 서버가 처리했는지 모르므로 unknown: 같은 요청 번호·같은 본문으로만 다시 확인한다.
 */
export function classifyCandidate(status: number, body: unknown, sent: { recordId: string; testId: string; body: CandidateBody }): CandidateOutcome {
  if (status === 200 || status === 201) {
    const parsed = reply.safeParse(body);
    if (!parsed.success) return { kind: "unknown" };
    const value = parsed.data;
    const bound = lower(value.requestId) === lower(sent.body.requestId) && lower(value.recordId) === lower(sent.recordId) && lower(value.testId) === lower(sent.testId)
      && lower(value.projectId) === lower(sent.body.projectId) && lower(value.sceneId) === lower(sent.body.sceneId);
    return bound && (status === 201) === (value.outcome === "created") ? { kind: "ok", value } : { kind: "unknown" };
  }
  if (status === 409 && codeOf(body) === "in_progress") {
    const id = z.uuid().safeParse((body as { requestId?: unknown }).requestId);
    return { kind: "in_progress", requestId: id.success ? id.data : null };
  }
  if (status === 401) return { kind: "login" };
  if (status === 403) return { kind: "rejected", code: "forbidden" };
  if (status === 404) return { kind: "rejected", code: "not_found" };
  if (status === 409) { const code = codeOf(body); return { kind: "rejected", code: conflictCodes.has(code) ? code as CandidateCode : "conflict" }; }
  if (status === 400 || status === 422) return { kind: "rejected", code: "invalid_input" };
  return { kind: "unknown" };
}

export async function sendCandidate(recordId: string, testId: string, body: CandidateBody, fetcher: typeof fetch = fetch): Promise<CandidateOutcome> {
  try {
    const response = await fetcher(sceneCandidatePath(recordId, testId), { method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return classifyCandidate(response.status, await response.json().catch(() => null), { recordId, testId, body });
  } catch { return { kind: "unknown" }; }
}

export const candidateMessages: Record<CandidateCode, string> = {
  not_found: "그 프로젝트나 이 시험 기록을 찾지 못했어요. 목록을 다시 불러와 주세요.",
  forbidden: "이 계정은 장면 후보를 올릴 권한이 없어요.",
  original_missing: "이 결과는 원본 파일이 보존되지 않아 장면 후보로 올릴 수 없어요. '결과 테스트'의 '공정 시작'으로 이미지를 새로 만든 뒤, 새 결과에서 다시 등록해 주세요.",
  stale_project_revision: "그사이 프로젝트가 바뀌었어요. 장면 목록을 다시 불러온 뒤 다시 등록해 주세요(새 요청으로 보내요).",
  request_conflict: "같은 요청 번호로 다른 내용이 처리돼 있어요. 장면을 다시 골라 새로 등록해 주세요.",
  stage_locked: "이 프로젝트의 장면 제작 단계가 닫혀 있어서 후보를 올릴 수 없어요.",
  plan_not_approved: "기획이 승인되지 않아 장면 후보를 올릴 수 없어요.",
  asset_not_ready: "이 결과를 장면에 올릴 자료가 아직 준비되지 않았어요. 잠시 뒤 다시 등록해 주세요(새 요청으로 보내요).",
  conflict: "다른 변경과 겹쳤어요. 장면 목록을 다시 불러와 주세요.",
  invalid_input: "요청 형식이 맞지 않아 보내지 못했어요. 화면을 새로 고친 뒤 다시 시도해 주세요.",
};
export function candidateDoneText(value: CandidateReply, sceneLabel: string) {
  return {
    created: `${sceneLabel}에 후보 버전 ${value.version}로 등록했어요. 이미지는 비공개 자료로 저장됐어요. 장면 선택은 바뀌지 않았어요.`,
    existing: `이 결과는 이미 ${sceneLabel}의 후보 버전 ${value.version}로 등록돼 있어요(새로 만들지 않았어요).`,
    replayed: `앞서 보낸 요청이 이미 처리돼 ${sceneLabel}의 후보 버전 ${value.version}로 등록돼 있어요(새로 만들지 않았어요).`,
  }[value.outcome];
}

/** 결과를 모르는 요청은 같은 탭의 새로고침 뒤에도 같은 번호로만 확인하도록 sessionStorage에 남긴다. */
const pending = z.object({ body: z.object({ requestId: z.uuid(), authorized: z.literal(true), projectId: z.string().min(1).max(64),
  projectRevision: z.number().int().positive(), sceneId: z.string().min(1).max(64) }), sceneLabel: z.string().max(200), projectTitle: z.string().max(300) });
export type PendingCandidate = z.infer<typeof pending>;
export const pendingCandidateKey = (recordId: string, testId: string) => `style-dna-scene-candidate:${recordId}:${testId}`;
export function readPendingCandidate(recordId: string, testId: string): PendingCandidate | null {
  try { const parsed = pending.safeParse(JSON.parse(sessionStorage.getItem(pendingCandidateKey(recordId, testId)) ?? "null")); return parsed.success ? parsed.data : null; }
  catch { return null; }
}
export function writePendingCandidate(recordId: string, testId: string, value: PendingCandidate | null) {
  try {
    if (value) sessionStorage.setItem(pendingCandidateKey(recordId, testId), JSON.stringify(value));
    else sessionStorage.removeItem(pendingCandidateKey(recordId, testId));
  } catch { /* 저장소를 못 쓰면 이 화면 안에서만 보류를 지킨다 */ }
}

/** 계약안의 요청 번호는 UUIDv7(RFC 9562): 앞 48비트 밀리초 시각, 버전 7, 변형 10, 나머지 무작위. */
export function newCandidateRequestId(now = Date.now(), random: (bytes: Uint8Array) => Uint8Array = bytes => crypto.getRandomValues(bytes)) {
  const bytes = random(new Uint8Array(16));
  for (let i = 0; i < 6; i++) bytes[i] = Math.floor(now / 2 ** (8 * (5 - i))) % 256;
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
