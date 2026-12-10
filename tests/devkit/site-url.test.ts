import { describe, expect, it } from "vitest";
import { checkKitSiteUrl, checkKitSupabaseUrl, isPublicAddress } from "@/lib/devkit/site-url";

describe("키트 사이트 주소 검사", () => {
  it("https 이름 주소는 받고 끝 빗금을 뗀다", () => {
    expect(checkKitSiteUrl(" https://Hong-Insta.vercel.app/ ")).toEqual({ ok: true, url: "https://hong-insta.vercel.app" });
    expect(checkKitSiteUrl("https://my.example.com/app/")).toEqual({ ok: true, url: "https://my.example.com/app" });
  });
  it.each([
    ["", "empty"], [null, "empty"], ["nope", "not_url"], ["http://a.vercel.app", "not_https"],
    ["https://user:pw@a.vercel.app", "credentials"], ["https://user@a.vercel.app", "credentials"],
    ["https://a.vercel.app:8443", "port"], ["https://127.0.0.1", "ip_literal"], ["https://[::1]", "ip_literal"],
    ["https://10.0.0.5/x", "ip_literal"], ["https://2130706433", "ip_literal"], ["https://0x7f000001", "ip_literal"],
    ["https://localhost", "private_host"], ["https://db.internal", "private_host"], ["https://router.local", "private_host"],
    ["https://intranet", "private_host"], ["https://a.vercel.app/?x=1", "query_or_hash"], ["https://a.vercel.app/#x", "query_or_hash"],
    ["https://a.vercel.app/?", "query_or_hash"], ["https://a.vercel.app/" + "x".repeat(300), "too_long"],
  ])("%s 거절(%s)", (input, reason) => {
    expect(checkKitSiteUrl(input)).toEqual({ ok: false, reason });
  });
});

describe("키트 Supabase 주소 검사", () => {
  it("프로젝트.supabase.co 만 받는다", () => {
    expect(checkKitSupabaseUrl("https://abcd1234.supabase.co/")).toEqual({ ok: true, url: "https://abcd1234.supabase.co" });
  });
  it.each([
    "https://abcd.supabase.co/rest/v1", "https://abcd.supabase.co.evil.com", "https://supabase.co",
    "https://a.b.supabase.co", "https://evil.example.com",
  ])("%s 거절", (input) => {
    expect(checkKitSupabaseUrl(input)).toEqual({ ok: false, reason: "not_supabase" });
  });
  it("http는 앞 단계에서 거절", () => {
    expect(checkKitSupabaseUrl("http://abcd.supabase.co")).toEqual({ ok: false, reason: "not_https" });
  });
});

describe("풀린 주소가 공용 주소인지", () => {
  it.each(["76.76.21.21", "8.8.8.8", "2606:4700::1111"])("%s 공용", (ip) => expect(isPublicAddress(ip)).toBe(true));
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
    "224.0.0.1", "198.18.0.1", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "2001:db8::1", "not-ip",
  ])("%s 막음", (ip) => expect(isPublicAddress(ip)).toBe(false));
});
