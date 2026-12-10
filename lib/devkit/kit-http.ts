import "server-only";
// 키트 사이트·키트 Supabase로 나가는 HTTPS 요청. 이름을 먼저 풀어 모든 주소가 공용 주소인지 확인하고,
// 그 주소로 연결을 고정한다(DNS 되붙이기 막기). 다른 곳으로 넘기기(redirect)는 따라가지 않고, 시간·본문 크기에 상한을 둔다.
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isPublicAddress } from "./site-url";

export type KitResponse = { status: number; headers: Record<string, string>; body: Buffer; ms: number };
export type KitRequest = {
  method: "GET" | "HEAD" | "POST";
  url: string;
  headers?: Record<string, string>;
  body?: Buffer;
  timeoutMs: number;
  maxBytes: number;
  signal?: AbortSignal;
};
export type KitSend = (input: KitRequest) => Promise<KitResponse>;

export class KitHttpError extends Error {
  constructor(readonly code: "blocked" | "unreachable" | "timed_out" | "too_large") { super(code); this.name = "KitHttpError"; }
}

export const sendKitRequest: KitSend = async (input) => {
  const url = new URL(input.url);
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password) throw new KitHttpError("blocked");
  let addresses: { address: string; family: number }[];
  try { addresses = await lookup(url.hostname, { all: true, verbatim: true }); }
  catch { throw new KitHttpError("unreachable"); }
  if (addresses.length === 0 || !addresses.every((a) => isPublicAddress(a.address))) throw new KitHttpError("blocked");
  const pinned = addresses[0];
  const startedAt = performance.now();
  return new Promise<KitResponse>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => { if (!settled) { settled = true; clearTimeout(timer); fn(); } };
    const req = httpsRequest({
      host: url.hostname, servername: url.hostname, port: 443, method: input.method, path: url.pathname + url.search,
      headers: { ...input.headers, "accept-encoding": "identity", ...(input.body && { "content-length": String(input.body.byteLength) }) },
      lookup: (_host, options, callback) => {
        if ((options as { all?: boolean }).all) (callback as (e: null, a: { address: string; family: number }[]) => void)(null, [pinned]);
        else (callback as (e: null, a: string, f: number) => void)(null, pinned.address, pinned.family);
      },
      signal: input.signal,
    }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > input.maxBytes) { req.destroy(); finish(() => reject(new KitHttpError("too_large"))); return; }
        chunks.push(chunk);
      });
      res.on("end", () => finish(() => resolve({
        status: res.statusCode ?? 0,
        headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : String(v ?? "")])),
        body: Buffer.concat(chunks), ms: Math.round(performance.now() - startedAt),
      })));
      res.on("error", () => finish(() => reject(new KitHttpError("unreachable"))));
    });
    const timer = setTimeout(() => { req.destroy(); finish(() => reject(new KitHttpError("timed_out"))); }, input.timeoutMs);
    req.on("error", () => finish(() => reject(new KitHttpError(input.signal?.aborted ? "timed_out" : "unreachable"))));
    req.end(input.body);
  });
};
