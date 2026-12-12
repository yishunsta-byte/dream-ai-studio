import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { proxyAuthTimingHeader, readProxyAuthMs } from "./proxy-timing";

// BACKEND-ADMIN-SERVER-TIMING-1209: 쉰 뒤 첫 관리자 요청 지연의 원인 구분용 계측.
// 요청 하나 안에서만 시간을 모으고(AsyncLocalStorage), 로그인 확인이 허용 관리자(verified)로 끝난 응답에만
// Server-Timing 헤더를 붙인다. 이름·설명은 고정 목록에서만 오며 사용자 입력·비밀값·주소·계정 정보를 넣지 않는다.
// 감싸지 않은 경로에서는 기록 함수가 아무것도 하지 않는다.

const instance = randomBytes(4).toString("hex");
const bootedAt = Date.now();
let served = 0;

export type TimingName = "proxy-auth" | "auth" | "cred-conn" | "cred-tx" | "sdna-conn" | "sdna-tx";
type Entry = { name: TimingName; dur: number; desc?: string };
type Collector = { entries: Entry[]; verified: boolean };

const collector = new AsyncLocalStorage<Collector>();
const entryLimit = 24;
const safeDesc = /^[a-z0-9-]{1,24}$/;

export function recordTiming(name: TimingName, startedAt: number, desc?: string) {
  const current = collector.getStore();
  if (!current || current.entries.length >= entryLimit) return;
  current.entries.push({ name, dur: performance.now() - startedAt, ...(desc && safeDesc.test(desc) && { desc }) });
}

export function markVerifiedAdmin() {
  const current = collector.getStore();
  if (current) current.verified = true;
}

type Connectable<C> = { connect(): Promise<C>; idleCount?: number; totalCount?: number; waitingCount?: number;
  options?: { max?: number } };

// pg Pool의 상태 값으로 연결 출처를 적는다: 놀던 연결 재사용(reuse), 새로 맺음(new), 앞 요청을 기다림(wait).
// 풀이 이미 꽉 찼으면(열린·여는 중 연결 수 ≥ max) 대기자가 아직 0이어도 첫 대기자다(Tester 재현: max 1 점유 뒤 첫 요청).
export async function timedConnect<C>(name: Extract<TimingName, `${string}-conn`>, pool: Connectable<C>): Promise<C> {
  if (!collector.getStore()) return pool.connect();
  const idle = pool.idleCount ?? 0, waiting = pool.waitingCount ?? 0;
  const max = pool.options?.max, total = pool.totalCount;
  const full = typeof max === "number" && typeof total === "number" && total >= max;
  const desc = idle > waiting ? "reuse" : waiting > 0 || idle > 0 || full ? "wait" : "new";
  const startedAt = performance.now();
  try { return await pool.connect(); }
  finally { recordTiming(name, startedAt, desc); }
}

const format = (entry: Entry) => `${entry.name};dur=${entry.dur.toFixed(1)}${entry.desc ? `;desc=${entry.desc}` : ""}`;

export function withServerTiming<A extends unknown[]>(handler: (...args: A) => Response | Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    const current: Collector = { entries: [], verified: false };
    const order = ++served;
    const startedAt = performance.now();
    const response = await collector.run(current, () => handler(...args));
    if (!current.verified) return response;
    // 앞단(proxy.ts) 로그인 확인 시간(BACKEND-PROXY-AUTH-TIMING-1211): 앞단이 쓴 내부 머리글을 숫자 검사 뒤에만 싣는다.
    const request = args[0] instanceof Request ? args[0] : undefined;
    const proxyAuth = readProxyAuthMs(request?.headers.get(proxyAuthTimingHeader));
    const value = [`inst;desc=${instance}`, `boot;dur=${Date.now() - bootedAt}`, `n;desc=${order}`,
      ...(proxyAuth === undefined ? [] : [format({ name: "proxy-auth", dur: proxyAuth })]), ...current.entries.map(format), `app;dur=${(performance.now() - startedAt).toFixed(1)}`].join(", ");
    try {
      response.headers.append("server-timing", value);
      return response;
    } catch {
      const headers = new Headers(response.headers);
      headers.append("server-timing", value);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
  };
}
