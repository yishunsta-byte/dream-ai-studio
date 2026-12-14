import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_READ_CLAIMS_HEADER, AUTH_MESSAGES, adminLoginPath, authMode, authReady, isAdminPath, isAllowedEmail, isAdminReadClaimsRequest, isAnonymousPublicPath, isPublicPath, loginPath, supabasePublicConfig } from "@/lib/auth/config";
import { COVER_ALLOW, isCoverReadMethod, parseCoverPath } from "@/lib/public-showcase/cover-path";
import { parsePlaybackPath } from "@/lib/public-showcase/playback-path";
import { formatProxyAuthMs, proxyAuthTimingHeader } from "@/lib/observability/proxy-timing";

function deny(request: NextRequest, status: 401 | 403 | 503, code: string, message: string, carry?: NextResponse) {
  const { pathname, search } = request.nextUrl;
  let response: NextResponse;
  if (pathname.startsWith("/api/")) response = NextResponse.json({ error: message, code }, { status });
  else if (status === 503) response = new NextResponse(message, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
  else {
    // proxy는 절대 주소만 받으므로 Next가 만든 요청 주소(nextUrl)에 경로만 바꿔 붙인다.
    // x-forwarded-host로 다른 사이트가 끼어들지 않는지는 실제 서버 시험으로 확인한다(T-182 검수 F182-2).
    const target = request.nextUrl.clone();
    // T-243: /admin 아래는 관리자 로그인 화면으로 보낸다(판정 기준은 같고 목적지만 다름).
    const admin = isAdminPath(pathname);
    const path = status === 401
      ? admin ? adminLoginPath({ next: `${pathname}${search}` }) : loginPath({ next: `${pathname}${search}` })
      : admin ? adminLoginPath({ error: "forbidden" }) : loginPath({ error: "forbidden" });
    const login = new URL(path, "http://same-site.invalid");
    target.pathname = login.pathname;
    target.search = login.search;
    target.hash = "";
    response = NextResponse.redirect(target, 307);
  }
  carry?.cookies.getAll().forEach((cookie) => response.cookies.set(cookie));
  response.headers.set("cache-control", "no-store");
  return response;
}

// 정확히 "/api/admin"과 그 아래만. 대소문자·다른 접두어는 아래 기존 getUser 확인을 그대로 탄다.
const isAdminApiPath = (pathname: string) => pathname === "/api/admin" || pathname.startsWith("/api/admin/");

export async function proxy(request: NextRequest) {
  // 공개 메인 "/"와 고정 이미지 6개: 로그인 설정·세션과 상관없이 바로 통과(세션 갱신·쿠키 쓰기 없음).
  // 다른 모든 경로는 아래 기존 순서(설정 확인 → 세션 갱신 → 공개 인증 경로 → 로그인·허용 확인)를 그대로 거친다.
  if (isAnonymousPublicPath(request.nextUrl.pathname)) {
    return NextResponse.next();
  }
  if (request.headers.has("x-dream-playback-path") || request.nextUrl.pathname.toLowerCase().replace(/\/$/, "") === "/api/publication-playback") {
    return new NextResponse(null, { status: 404, headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" } });
  }
  const playback = parsePlaybackPath(request.nextUrl.pathname);
  if (playback && request.url.includes("?")) {
    return new NextResponse(null, { status: 404, headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" } });
  }
  if (request.nextUrl.search === "" && (playback || parseCoverPath(request.nextUrl.pathname))) {
    if (playback && isCoverReadMethod(request.method)) {
      const headers = new Headers(request.headers);
      headers.delete(ADMIN_READ_CLAIMS_HEADER);
      headers.set("x-dream-playback-path", request.nextUrl.pathname);
      return NextResponse.next({ request: { headers } });
    }
    if (isCoverReadMethod(request.method)) return NextResponse.next();
    return new NextResponse(null, { status: 405, headers: { allow: COVER_ALLOW, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  }
  if (authMode() === "off") return NextResponse.next();
  const config = supabasePublicConfig();
  if (!config || !authReady()) return deny(request, 503, "AUTH_UNAVAILABLE", AUTH_MESSAGES.unavailable);

  // 바깥에서 보낸 앞단 시간 머리글은 믿지 않는다(로그인 확인이 끝난 요청에만 아래에서 다시 쓴다).
  request.headers.delete(proxyAuthTimingHeader);
  // BACKEND-IDLE-ROUTE-AUTH-1214: 읽기 표시도 바깥 값은 지우고, 아래 관리자 API 갈래에서 허용 목록에 맞을 때만 단다.
  request.headers.delete(ADMIN_READ_CLAIMS_HEADER);
  let response = NextResponse.next({ request });
  const supabase = createServerClient(config.url, config.anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookies) => {
        cookies.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  // BACKEND-PROXY-ADMIN-API-SESSION-1213: 관리자 API는 경로가 스스로 getUser·허용 이메일을 확인한다
  // (tests/api-auth.test.ts "direct route calls without proxy"가 모든 /api/admin 경로를 앞단 없이 묶는다).
  // 그래서 앞단은 세션 갱신(쿠키 쓰기)과 세션 없음 401만 맡고, 인증 서버 확인(getUser)은 경로 1회로 줄인다.
  // getSession은 쿠키를 읽고 만료됐을 때만 갱신한다. 여기서 사용자 정보(이메일)는 믿지도 쓰지도 않는다.
  if (isAdminApiPath(request.nextUrl.pathname)) {
    const sessionStartedAt = performance.now();
    const { data: { session } } = await supabase.auth.getSession();
    const sessionMs = performance.now() - sessionStartedAt;
    if (!session) return deny(request, 401, "AUTH_REQUIRED", AUTH_MESSAGES.required, response);
    request.headers.set(proxyAuthTimingHeader, formatProxyAuthMs(sessionMs));
    if (isAdminReadClaimsRequest(request.method, request.nextUrl.pathname)) request.headers.set(ADMIN_READ_CLAIMS_HEADER, "1");
    const forwarded = NextResponse.next({ request });
    response.cookies.getAll().forEach((cookie) => forwarded.cookies.set(cookie));
    return forwarded;
  }
  // 세션을 새로 고친다. getUser는 Supabase 인증 서버에 토큰을 확인한다.
  const authStartedAt = performance.now();
  const { data: { user } } = await supabase.auth.getUser();
  const authMs = performance.now() - authStartedAt;
  if (isPublicPath(request.nextUrl.pathname)) return response;
  if (!user) return deny(request, 401, "AUTH_REQUIRED", AUTH_MESSAGES.required, response);
  if (!isAllowedEmail(user.email)) return deny(request, 403, "AUTH_FORBIDDEN", AUTH_MESSAGES.forbidden, response);
  // BACKEND-PROXY-AUTH-TIMING-1211: 로그인 확인 시간을 뒤 경로로 넘긴다(관리자 GET의 Server-Timing에 proxy-auth로 표시).
  // 요청 머리글을 바꾸면 응답을 다시 만들어야 하므로, 세션 갱신 쿠키는 그대로 옮겨 싣는다.
  request.headers.set(proxyAuthTimingHeader, formatProxyAuthMs(authMs));
  const forwarded = NextResponse.next({ request });
  response.cookies.getAll().forEach((cookie) => forwarded.cookies.set(cookie));
  return forwarded;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|fonts/).*)"],
};
