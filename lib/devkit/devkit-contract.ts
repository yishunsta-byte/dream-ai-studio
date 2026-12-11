// 배포키트 관리자 API의 입력·응답 모양(화면과 서버가 함께 쓴다). 키 값은 응답에 절대 넣지 않는다.
import { z } from "zod";
import { DEVKIT_KITS } from "./devkit-kits";

// 화면이 계약 파일 하나에서 키트 목록·카탈로그를 가져다 쓸 수 있게 다시 내보낸다(node 모듈 없음).
export { DEVKIT_CATALOG, DEVKIT_KITS, isDevkitKit, type DevkitCatalogEntry, type DevkitKit } from "./devkit-kits";

export const devkitApiPath = "/api/admin/devkit/sites";
export const devkitKit = z.enum(DEVKIT_KITS);

/** 키트 Supabase 관리자 키(service role): 옛 JWT 형식 또는 새 sb_secret_ 형식. 2048바이트 암호문 상한 안. */
export const devkitServiceKey = z.string().max(2000).regex(
  /^(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|sb_secret_[A-Za-z0-9_-]{20,200})$/,
);

const version = z.number().int().min(0).max(2_147_483_646);

/** PUT: serviceKey가 없으면 지금 키를 그대로 두고, null이면 지운다. */
export const devkitSiteWrite = z.strictObject({
  expectedVersion: version,
  siteUrl: z.string().max(400),
  supabaseUrl: z.string().max(400).nullable(),
  serviceKey: devkitServiceKey.nullable().optional(),
});
export type DevkitSiteWrite = z.infer<typeof devkitSiteWrite>;

/** 복원 실행: 미리보기에서 받은 SHA-256과 확인 글자("<키트> 복원")가 맞아야 한다. */
export const devkitRestoreConfirm = (kit: string) => `${kit} 복원`;

export type DevkitCheckCode =
  | "ok" | "site_unreachable" | "site_status" | "site_blocked" | "key_missing" | "key_rejected" | "not_installed"
  | "supabase_unreachable" | "timed_out";
export type DevkitCheck = {
  checkedAt: string; code: DevkitCheckCode; siteStatus: number | null; siteMs: number | null;
  installed: boolean | null; tableCount: number | null;
};

export type DevkitSiteView = {
  kit: z.infer<typeof devkitKit>;
  title: string; kitVersion: string | null; appVersion: string | null;
  configured: boolean; version: number; siteUrl: string | null; supabaseUrl: string | null; keySaved: boolean;
  lastCheck: DevkitCheck | null; lastBackupAt: string | null; updatedAt: string | null;
};
/** GET /sites/:kit 에만 붙는 최근 백업 기록(최대 10개). 묶음 파일은 서버에 두지 않고 관리자가 내려받아 보관한다. */
export type DevkitBackupView = { id: string; createdAt: string; kitVersion: string; sha256: string; sizeBytes: number;
  tableCounts: Record<string, number> };

export const devkitCheckShape = z.strictObject({
  checkedAt: z.iso.datetime(),
  code: z.enum(["ok", "site_unreachable", "site_status", "site_blocked", "key_missing", "key_rejected", "not_installed",
    "supabase_unreachable", "timed_out"]),
  siteStatus: z.number().int().min(100).max(599).nullable(),
  siteMs: z.number().int().min(0).max(600_000).nullable(),
  installed: z.boolean().nullable(),
  tableCount: z.number().int().min(0).max(10_000).nullable(),
});
