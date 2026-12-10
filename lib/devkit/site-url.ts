// 배포키트 사이트·키트 Supabase 주소 검사(순수 함수). 서버는 등록된 주소만 부르고,
// 내부망·사설 주소·계정 표시·다른 포트로는 절대 나가지 않는다(SSRF 막기).
import { isIP } from "node:net";

export type UrlCheck = { ok: true; url: string } | { ok: false; reason: UrlRejectReason };
export type UrlRejectReason =
  | "empty" | "too_long" | "not_url" | "not_https" | "credentials" | "port" | "ip_literal"
  | "private_host" | "query_or_hash" | "not_supabase";

const MAX_SITE_URL = 300;
const PRIVATE_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home", ".corp", ".intranet", ".arpa"];

function base(input: unknown): { ok: true; url: URL } | { ok: false; reason: UrlRejectReason } {
  if (typeof input !== "string" || input.trim() === "") return { ok: false, reason: "empty" };
  const text = input.trim();
  if (text.length > MAX_SITE_URL) return { ok: false, reason: "too_long" };
  let url: URL;
  try { url = new URL(text); } catch { return { ok: false, reason: "not_url" }; }
  if (url.protocol !== "https:") return { ok: false, reason: "not_https" };
  if (url.username || url.password || text.slice(8).split("/")[0].includes("@")) return { ok: false, reason: "credentials" };
  if (url.port !== "") return { ok: false, reason: "port" };
  const host = url.hostname.toLowerCase();
  if (isIP(host.replace(/^\[|\]$/g, "")) !== 0 || /^[0-9.]+$/.test(host) || /^0x/i.test(host)) return { ok: false, reason: "ip_literal" };
  if (!host.includes(".") || host === "localhost" || PRIVATE_SUFFIXES.some((s) => host.endsWith(s))) {
    return { ok: false, reason: "private_host" };
  }
  if (url.search !== "" || url.hash !== "" || text.includes("?") || text.includes("#")) return { ok: false, reason: "query_or_hash" };
  return { ok: true, url };
}

/** 키트 사이트 주소: https, 기본 포트, 이름 주소만. 끝 빗금은 떼고 경로는 남긴다. */
export function checkKitSiteUrl(input: unknown): UrlCheck {
  const r = base(input);
  if (!r.ok) return r;
  const path = r.url.pathname.replace(/\/+$/, "");
  const url = `https://${r.url.hostname.toLowerCase()}${path}`;
  if (url.length > MAX_SITE_URL) return { ok: false, reason: "too_long" };
  return { ok: true, url };
}

/** 키트 Supabase 주소: https://<프로젝트>.supabase.co 만(경로 없음). */
export function checkKitSupabaseUrl(input: unknown): UrlCheck {
  const r = base(input);
  if (!r.ok) return r;
  const host = r.url.hostname.toLowerCase();
  if (!/^[a-z0-9-]{1,63}\.supabase\.co$/.test(host) || r.url.pathname.replace(/\/+$/, "") !== "") {
    return { ok: false, reason: "not_supabase" };
  }
  return { ok: true, url: `https://${host}` };
}

/** 이름을 풀어 얻은 주소가 공용 인터넷 주소인지(사설·예약·되돌림 주소면 false). DNS 되붙이기 막기용. */
export function isPublicAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) {
    const [a, b] = address.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || b === 0)) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    return true;
  }
  if (kind === 6) {
    const v = address.toLowerCase();
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicAddress(mapped[1]);
    if (v === "::" || v === "::1") return false;
    if (/^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v)) return false;
    if (v.startsWith("64:ff9b:") || v.startsWith("2001:db8") || v.startsWith("::ffff:")) return false;
    return true;
  }
  return false;
}
