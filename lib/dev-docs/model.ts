import { z } from "zod";

export const devDocsPath = "/admin/dev-docs";
export const tabs = [
  ["overview", "한눈에 보기"],
  ["active", "개발 진행 중"],
  ["completed", "개발완료"],
  ["approval", "개발승인 대기중"],
  ["planned", "개발 예정"],
  ["requests", "관리자 실행요청"],
  ["guidelines", "지침 관리"],
] as const;
export type Tab = typeof tabs[number][0];
export const taskLabels = {
  planned: "예정", approval: "승인 대기", active: "진행 중", review: "검수 대기", blocked: "차단", done: "완료", cancelled: "취소",
} as const;
export type TaskState = keyof typeof taskLabels;
export const requestLabels = {
  approval: "승인", execution: "관리자 직접 실행", proposal: "문서 수정안", memo: "역할 메모",
} as const;
export const requestStates = {
  open: "대기", active: "처리 중", verified: "처리 완료", rejected: "반려", conflict: "충돌",
} as const;
export const deployLabels = { local: "로컬", pending: "미배포", deployed: "배포 완료" } as const;
export const answerLabels = { REPORTED: "중간 보고", VERIFIED: "처리 완료", ANSWERED: "답변", REJECTED: "반려", DEFERRED: "보류" } as const;
/** Controller의 마지막 관리자 답변. 이전 발행본에는 없으므로 선택 항목이다. */
export type LatestAnswer = { summary: string; at: string; resolution?: string };
export const id = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,95}$/i);
const short = z.string().trim().min(1).max(200);
const note = z.string().trim().min(1).max(2000);
export const hash = z.string().regex(/^[a-f0-9]{64}$/);
const evidence = z.string().trim().min(1).max(600);
const revision = z.number().int().min(1);
const taskInput = z.object({
  id, title: short, program: id, role: id, session: short.optional(), priority: z.enum(["P0", "P1", "P2", "P3", "P4"]),
  dependencies: z.array(id).max(30).default([]), scope: note, acceptance: note, next: note,
});
const op = z.discriminatedUnion("kind", [
  taskInput.extend({ kind: z.literal("task-create") }),
  z.object({ kind: z.literal("task-assign"), id, revision, action: z.enum(["assign", "deliver", "accept"]), session: short.optional(), evidence }),
  z.object({ kind: z.literal("task-move"), id, revision, state: z.enum(["active", "review", "done", "blocked"]), note, evidence: evidence.optional() }),
  z.object({ kind: z.literal("deployment"), id, revision, deployment: z.enum(["local", "pending", "deployed"]), version: short, evidence }),
  z.object({ kind: z.literal("request-create"), task: id, type: z.enum(["approval", "execution", "proposal", "memo"]), role: id,
    title: short, scope: note, next: note, document: id.optional(), base: hash.optional(),
    proposed: z.string().min(1).max(65536).optional() }),
  z.object({ kind: z.literal("request-move"), id, revision, action: z.enum(["start", "verify", "reject"]), evidence }),
]);
export const packet = z.object({ event: z.uuid(), operation: op });
export type Operation = z.infer<typeof op>;
export type Packet = z.infer<typeof packet>;
export type Actor = { id: string; role: string; admin: boolean };
export type Task = z.infer<typeof taskInput> & {
  state: TaskState; revision: number; updated: string | null; completedAt?: string; assignedAt?: string; deliveredAt?: string;
  acceptedAt?: string; startedAt?: string;
  deployment?: { state: keyof typeof deployLabels; version: string; evidence: string; at: string };
  evidence?: string; source: "controller" | "manual"; originalState?: string;
};
export type WorkRequest = {
  id: string; task: string; type: keyof typeof requestLabels; role: string; title: string; scope: string; next: string;
  status: keyof typeof requestStates; revision: number; created: string | null; updated: string | null; requester?: string;
  document?: string; base?: string; proposed?: string; evidence?: string; actor?: string;
  source: "controller" | "manual"; originalState?: string; latest?: LatestAnswer;
};
export type History = { item: string; action: string; actor: string; at: string; detail: string };
export type Filters = { role?: string; program?: string; state?: string; days?: string; q?: string };
export class DevDocsError extends Error {
  constructor(readonly status: 400 | 403 | 404 | 409 | 503, message: string) { super(message); }
}
export function byTab(tasks: Task[], tab: Tab) {
  switch (tab) {
    case "active": return tasks.filter(t => ["active", "review", "blocked"].includes(t.state));
    case "completed": return tasks.filter(t => t.state === "done");
    case "approval": return tasks.filter(t => t.state === "approval");
    case "planned": return tasks.filter(t => t.state === "planned");
    default: return tasks;
  }
}
export function applyFilters(tasks: Task[], filters: Filters, now = Date.now()) {
  const since = filters.days === "7" || filters.days === "30" ? now - Number(filters.days) * 86400000 : null;
  const query = filters.q?.trim().toLowerCase();
  return tasks.filter(t => (!filters.role || filters.role === t.role) && (!filters.program || filters.program === t.program)
    && (!filters.state || filters.state === t.state) && (since === null || (t.updated && Date.parse(t.updated) >= since))
    && (!query || `${t.id} ${t.title}`.toLowerCase().includes(query)));
}
export function cleanMarkdown(text: string) {
  return text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
}
