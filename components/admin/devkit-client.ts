import { z } from "zod";
import { DEVKIT_KITS, devkitApiPath, devkitRestoreConfirm, type DevkitBackupView, type DevkitCheck, type DevkitKit, type DevkitSiteView }
  from "@/lib/devkit/devkit-contract";

// DEVKIT-ADMIN-FRONT-1211: 배포키트 운영 화면의 요청 모듈(서버 계약 devkit-api-report.md, Claude-devkit 46e8eeed·d52fbd81).
// 경로·키트 목록·확인 글자는 계약 파일에서 가져온다(d52fbd81부터 계약 파일은 zod만 가져와 브라우저 묶음에 안전하다).
// 응답은 엄격하게 읽는다: 모르는 칸(키 값·키 앞뒤 글자 같은 것)이 하나라도 있으면 그 응답을 받지 않는다.
export const devkitSitesPath = devkitApiPath;
export const devkitKits = DEVKIT_KITS;
export type DevkitKitId = DevkitKit;
export const devkitConfirmText = (kit: DevkitKitId) => devkitRestoreConfirm(kit);

const stamp = z.iso.datetime({ offset: true });
const version = z.int().min(0).max(2_147_483_647);
const checkCodes = ["ok", "site_unreachable", "site_status", "site_blocked", "key_missing", "key_rejected", "not_installed",
  "supabase_unreachable", "timed_out"] as const;
const check = z.strictObject({
  checkedAt: stamp, code: z.enum(checkCodes), siteStatus: z.int().min(100).max(599).nullable(),
  siteMs: z.int().min(0).max(600_000).nullable(), installed: z.boolean().nullable(), tableCount: z.int().min(0).max(10_000).nullable(),
}) satisfies z.ZodType<DevkitCheck>;
const httpsUrl = z.string().max(400).refine(value => { try { return new URL(value).protocol === "https:"; } catch { return false; } });
const site = z.strictObject({
  kit: z.enum(devkitKits), title: z.string().min(1).max(80), kitVersion: z.string().max(20).nullable(), appVersion: z.string().max(20).nullable(),
  configured: z.boolean(), version, siteUrl: httpsUrl.nullable(), supabaseUrl: httpsUrl.nullable(), keySaved: z.boolean(),
  lastCheck: check.nullable(), lastBackupAt: stamp.nullable(), updatedAt: stamp.nullable(),
}) satisfies z.ZodType<DevkitSiteView>;
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const backup = z.strictObject({
  id: z.string().min(1).max(64), createdAt: stamp, kitVersion: z.string().max(20), sha256: sha, sizeBytes: z.int().min(0),
  tableCounts: z.record(z.string().max(120), z.int().min(0)),
}) satisfies z.ZodType<DevkitBackupView>;
const listReply = z.strictObject({ sites: z.array(site).length(devkitKits.length) })
  .refine(reply => reply.sites.every((item, index) => item.kit === devkitKits[index]));
const detailReply = z.strictObject({ site, backups: z.array(backup).max(10) });
const siteReply = z.strictObject({ site });
const checkReply = z.strictObject({ check });
const tableRows = z.array(z.strictObject({ name: z.string().max(120), rows: z.int().min(0) })).max(500);
const names = z.array(z.string().max(120)).max(500);
const preview = z.strictObject({
  sha256: sha, kitVersion: z.string().max(20), createdAt: stamp, backupId: z.string().min(1).max(64),
  restore: tableRows, skipped: names, skippedNoKey: names, totalRows: z.int().min(0), confirm: z.string().max(40),
});
const applied = preview.omit({ confirm: true }).extend({ done: tableRows });

export type DevkitSite = z.infer<typeof site>;
export type DevkitBackup = z.infer<typeof backup>;
export type DevkitPreview = z.infer<typeof preview>;
export type DevkitApplied = z.infer<typeof applied>;
export type DevkitCheckResult = z.infer<typeof check>;

/** 실패 종류: 서버 code를 그대로 싣고(모르는 code는 failed), 로그인·권한·연결 끊김은 따로 둔다. */
export type DevkitFailure = { kind: "login" | "forbidden" | "failed" | "lost" } | { kind: "code"; code: string; status: number; extra?: Record<string, unknown> };
export type DevkitOutcome<T> = { kind: "ok"; value: T } | DevkitFailure;

const knownCodes = new Set(["storage_unavailable", "unknown_kit", "invalid_input", "invalid_site_url", "invalid_supabase_url", "key_needs_supabase_url", "key_needs_reentry",
  "stale", "not_registered", "key_missing", "no_kit_version", "changed", "busy", "key_rejected", "too_many_rows", "too_large", "confirm_required",
  "unknown_backup", "kit_mismatch", "version_mismatch", "not_json", "restore_partial", "timed_out", "blocked", "unreachable", "bad_response",
  "not_installed", "supabase_unreachable", "lease_lost"]);

async function failure(response: Response): Promise<DevkitFailure> {
  if (response.status === 401) return { kind: "login" };
  if (response.status === 403) return { kind: "forbidden" };
  const body = await response.json().catch(() => undefined) as Record<string, unknown> | undefined;
  const code = typeof body?.code === "string" && knownCodes.has(body.code) ? body.code : undefined;
  if (!code) return { kind: "failed" };
  const extra: Record<string, unknown> = {};
  for (const key of ["reason", "table", "failedTable", "cause"]) if (typeof body?.[key] === "string") extra[key] = body[key];
  if (Array.isArray(body?.done)) { const done = tableRows.safeParse(body.done); if (done.success) extra.done = done.data; }
  // busy(DEVKIT-LEASE-1212): 다른 곳에서 돌고 있는 작업 종류와 다시 해 볼 만한 초. 모르는 값은 버린다.
  if (body?.op === "backup" || body?.op === "restore") extra.op = body.op;
  if (typeof body?.retryAfter === "number" && Number.isInteger(body.retryAfter) && body.retryAfter >= 0 && body.retryAfter <= 3600) extra.retryAfter = body.retryAfter;
  return { kind: "code", code, status: response.status, ...(Object.keys(extra).length && { extra }) };
}

async function call<T>(path: string, init: RequestInit, schema: z.ZodType<T>): Promise<DevkitOutcome<T>> {
  let response: Response;
  try { response = await fetch(path, { ...init, credentials: "same-origin", cache: "no-store" }); }
  catch { return { kind: "lost" }; }
  if (!response.ok) return failure(response);
  const parsed = schema.safeParse(await response.json().catch(() => undefined));
  return parsed.success ? { kind: "ok", value: parsed.data } : { kind: "failed" };
}

const kitPath = (kit: DevkitKitId, tail = "") => `${devkitSitesPath}/${kit}${tail}`;
const jsonWrite = (method: "PUT" | "POST", body: unknown, signal?: AbortSignal): RequestInit =>
  ({ method, signal, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export const readDevkitSites = (signal?: AbortSignal) =>
  call(devkitSitesPath, { method: "GET", signal }, listReply.transform(reply => reply.sites));
export const readDevkitSite = (kit: DevkitKitId, signal?: AbortSignal) => call(kitPath(kit), { method: "GET", signal }, detailReply);

/** 등록·고치기: serviceKey를 빼면 지금 키를 그대로 두고, null이면 지운다. 키 값은 이 요청 본문에만 실리고 화면 상태에 남기지 않는다. */
export type DevkitSiteInput = { expectedVersion: number; siteUrl: string; supabaseUrl: string | null; serviceKey?: string | null };
export const saveDevkitSite = (kit: DevkitKitId, input: DevkitSiteInput, signal?: AbortSignal) =>
  call(kitPath(kit), jsonWrite("PUT", input, signal), siteReply.transform(reply => reply.site));
export const checkDevkitSite = (kit: DevkitKitId, signal?: AbortSignal) =>
  call(kitPath(kit, "/check"), jsonWrite("POST", {}, signal), checkReply.transform(reply => reply.check));

/** 백업: 서버가 묶음 파일을 그대로 내려준다. 파일 이름·SHA-256·백업 번호는 응답 머리글에서 읽는다. */
export type DevkitBackupFile = { blob: Blob; fileName: string; sha256: string; backupId: string };
export async function backupDevkitSite(kit: DevkitKitId, signal?: AbortSignal): Promise<DevkitOutcome<DevkitBackupFile>> {
  let response: Response;
  try { response = await fetch(kitPath(kit, "/backup"), { ...jsonWrite("POST", {}, signal), credentials: "same-origin", cache: "no-store" }); }
  catch { return { kind: "lost" }; }
  if (!response.ok) return failure(response);
  const shaValue = response.headers.get("x-devkit-sha256") ?? "";
  const backupId = response.headers.get("x-devkit-backup-id") ?? "";
  const named = /filename="(devkit-[A-Za-z0-9._-]{1,120}\.json)"/.exec(response.headers.get("content-disposition") ?? "")?.[1];
  if (!sha.safeParse(shaValue).success || !backupId || backupId.length > 64) return { kind: "failed" };
  try {
    const blob = await response.blob();
    return { kind: "ok", value: { blob, fileName: named ?? `devkit-${kit}-${shaValue.slice(0, 8)}.json`, sha256: shaValue, backupId } };
  } catch { return { kind: "lost" }; }
}

/** 복원 미리보기·실행: 본문은 고른 묶음 파일 그대로다(화면은 파일을 해석하지 않고 서버 미리보기만 그린다). */
export const previewDevkitRestore = (kit: DevkitKitId, file: Blob, signal?: AbortSignal) =>
  call(kitPath(kit, "/restore?mode=preview"), { method: "POST", signal, headers: { "content-type": "application/json" }, body: file }, preview);
export function applyDevkitRestore(kit: DevkitKitId, file: Blob, sha256: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ mode: "apply", sha256, confirm: devkitConfirmText(kit) });
  return call(kitPath(kit, `/restore?${query}`), { method: "POST", signal, headers: { "content-type": "application/json" }, body: file }, applied);
}
