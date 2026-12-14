import "server-only";
import { headers } from "next/headers";
import { ADMIN_READ_CLAIMS_HEADER, authMode, authReady, isAllowedEmail } from "./config";
import { createSupabaseServer } from "./server";
import { markVerifiedAdmin, recordTiming } from "../observability/server-timing";

// 서버 인증 공통 판별(T-191, B4-PROJECT-READ-CONTRACT 2장).
// Backend actor는 이 결과의 verified.userId만 쓴다. 이메일→UUID 매핑, 요청 owner_id·헤더·쿠키 원문은 믿지 않는다.
export type ServerAuthDeniedCode = "AUTH_REQUIRED" | "AUTH_FORBIDDEN" | "AUTH_UNAVAILABLE";
export type ServerAuthResult =
  | { kind: "local" }
  | { kind: "verified"; userId: string; email: string }
  | { kind: "denied"; status: 401 | 403 | 503; code: ServerAuthDeniedCode };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const denied = (status: 401 | 403 | 503, code: ServerAuthDeniedCode): ServerAuthResult => ({ kind: "denied", status, code });

// 순서: 로그인 꺼짐 → 설정 → Supabase 연결·getUser 1회 → 오류/사용자 없음 → 허용 이메일 → UUID 형식.
// BACKEND-IDLE-ROUTE-AUTH-1214(주인님 B안): proxy가 허용 목록의 관리자 읽기 요청에만 단 표시가 있으면
// getUser 대신 getClaims로 토큰 서명(ES256 공개 열쇠, 라이브러리가 10분 보관)을 서버 안에서 검사한다.
// 그 뒤 판정(허용 이메일·UUID·오류 분류)은 같다. 대칭 열쇠 토큰이면 라이브러리가 getUser로 되돌아간다.
// 받아들인 위험: 강제 로그아웃·계정 정지는 이 읽기 경로에서 토큰 만료(기본 1시간)까지 늦게 반영된다.
// 결과를 모듈 전역에 저장하지 않는다(요청마다 새로 판별). 화면 그리기 안 공유는 render.ts의 React cache만 쓴다.
// Server-Timing 계측(BACKEND-ADMIN-SERVER-TIMING-1209): 감싼 관리자 경로에서만 auth 시간을 남기고,
// 허용 관리자(verified)일 때만 응답에 헤더가 붙는다. 판별 결과는 바뀌지 않는다.
export async function resolveServerAuth(): Promise<ServerAuthResult> {
  const startedAt = performance.now();
  const result = await resolveServerAuthOnce();
  recordTiming("auth", startedAt, result.kind);
  if (result.kind === "verified") markVerifiedAdmin();
  return result;
}

async function resolveServerAuthOnce(): Promise<ServerAuthResult> {
  if (authMode() === "off") return { kind: "local" };
  if (!authReady()) return denied(503, "AUTH_UNAVAILABLE");
  try {
    const supabase = await createSupabaseServer();
    if (!supabase) return denied(503, "AUTH_UNAVAILABLE");
    const user = (await adminReadClaimsRequested()) ? await claimsIdentity(supabase) : await userIdentity(supabase);
    if ("kind" in user) return user;
    if (typeof user.email !== "string" || !isAllowedEmail(user.email)) return denied(403, "AUTH_FORBIDDEN");
    // 허용된 사람인데 id가 UUID가 아니면 인증 응답 계약이 깨진 것이라 닫는다.
    if (typeof user.id !== "string" || !UUID.test(user.id)) return denied(503, "AUTH_UNAVAILABLE");
    return { kind: "verified", userId: user.id.toLowerCase(), email: user.email };
  } catch {
    return denied(503, "AUTH_UNAVAILABLE");
  }
}

type Supabase = NonNullable<Awaited<ReturnType<typeof createSupabaseServer>>>;
type Identity = { id: unknown; email: unknown };
type AuthFailure = { status?: number; name?: string };

// 인증 서버 장애는 503, 그 밖의 오류(만료·위조·서명 불일치 등)는 401. 값이 같이 와도 믿지 않는다.
function failed(error: AuthFailure): ServerAuthResult {
  const unavailable = (error.status !== undefined && error.status >= 500) || error.name === "AuthRetryableFetchError";
  return unavailable ? denied(503, "AUTH_UNAVAILABLE") : denied(401, "AUTH_REQUIRED");
}

async function userIdentity(supabase: Supabase): Promise<Identity | ServerAuthResult> {
  const { data, error } = await supabase.auth.getUser();
  if (error) return failed(error);
  const user = data?.user;
  return user ? { id: user.id, email: user.email } : denied(401, "AUTH_REQUIRED");
}

async function claimsIdentity(supabase: Supabase): Promise<Identity | ServerAuthResult> {
  const { data, error } = await supabase.auth.getClaims();
  if (error) return failed(error);
  const claims = data?.claims;
  // 로그인한 사용자 토큰만 받는다(익명 키·서비스 키 모양은 role이 달라 401).
  if (!claims || claims.role !== "authenticated") return denied(401, "AUTH_REQUIRED");
  return { id: claims.sub, email: claims.email };
}

// 표시는 proxy만 단다(바깥 값은 proxy가 지움). 요청 밖 호출·머리글 읽기 실패는 getUser 쪽으로 닫는다.
async function adminReadClaimsRequested() {
  try {
    return (await headers()).get(ADMIN_READ_CLAIMS_HEADER) === "1";
  } catch {
    return false;
  }
}
