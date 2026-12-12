// BACKEND-PROXY-AUTH-TIMING-1211: 앞단(proxy.ts)의 로그인 확인(Supabase getUser) 시간을 뒤 경로의 Server-Timing에 싣는다.
// 앞단은 Server-Timing 기록 범위 밖이라, 잰 값을 이 내부 요청 머리글에 숫자로만 실어 넘긴다.
// 앞단은 로그인 확인을 거치는 모든 요청에서 바깥에서 온 같은 머리글을 지우고, 확인이 끝난 요청에만 다시 쓴다.
// 읽는 쪽은 숫자 모양·범위를 다시 검사하고, 허용 관리자 응답에만 표시한다(withServerTiming 규칙 그대로).
// node 모듈을 쓰지 않는다(앞단에서도 불러옴).

export const proxyAuthTimingHeader = "x-dream-proxy-auth-ms";
const maxMs = 60_000;

export const formatProxyAuthMs = (ms: number) => Math.min(Math.max(ms, 0), maxMs).toFixed(1);

/** 머리글 값이 "0.0"~"60000.0" 모양의 숫자면 밀리초, 아니면 undefined. */
export function readProxyAuthMs(value: string | null | undefined) {
  if (!value || !/^\d{1,5}\.\d$/.test(value)) return undefined;
  const ms = Number(value);
  return ms <= maxMs ? ms : undefined;
}
