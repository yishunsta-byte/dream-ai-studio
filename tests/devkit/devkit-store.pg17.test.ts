// 배포키트 저장소를 실제 PG17(0001+0008만 설치)에 붙여 확인한다. DEVKIT_PG17_APP_URL·DEVKIT_PG17_ADMIN_URL이 있을 때만 돈다.
// 앱 연결은 dream_gemini_app(NOINHERIT·로그인만 켬)이고, 관리자 연결은 암호문을 들여다보거나 일부러 망가뜨리는 데만 쓴다.
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createAnalysisCredentialStores, readGeminiCredentialKeyRing } from "@/lib/reference-analysis/analysis-credential-store";

const appUrl = process.env.DEVKIT_PG17_APP_URL;
const adminUrl = process.env.DEVKIT_PG17_ADMIN_URL;
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const key1 = randomBytes(32).toString("base64url"), key2 = randomBytes(32).toString("base64url");
const jwt = (n: number) => `eyJhbGciOiJIUzI1NiJ9.${"x".repeat(n)}.c2lnbmF0dXJlX29ubHlfZm9yX3Rlc3Q`;
const keyA = jwt(40), longKey = jwt(1500);
const check = { checkedAt: "2026-12-10T09:00:00.000Z", code: "ok", siteStatus: 200, siteMs: 12, installed: true, tableCount: 3 } as const;

describe.runIf(appUrl && adminUrl)("배포키트 저장소 PG17", () => {
  const pool = new Pool({ connectionString: appUrl, max: 2 });
  const admin = new Pool({ connectionString: adminUrl, max: 1 });
  const ring = (primary: string) => readGeminiCredentialKeyRing(JSON.stringify({ primary, keys: { key1, key2 } }));
  const store = createAnalysisCredentialStores(pool, ring("key1")).devkit;
  afterAll(async () => { await pool.end(); await admin.end(); });

  it("등록·열기: 키는 암호문으로만 남고 목록에는 나오지 않는다", async () => {
    const saved = await store.write(A, "insta", { siteUrl: "https://hong-insta.vercel.app", supabaseUrl: "https://abcd1234.supabase.co", serviceKey: keyA }, 0);
    expect(saved).toMatchObject({ version: 1, keySaved: true, lastCheck: null, lastBackupAt: null });
    expect(JSON.stringify(await store.list(A))).not.toContain(keyA);
    expect((await store.open(A, "insta"))?.serviceKey).toBe(keyA);
    const { rows: [raw] } = await admin.query("SELECT key_id, octet_length(ciphertext) n, position(convert_to($1,'UTF8') in ciphertext) p FROM dream_gemini_credentials.devkit_sites WHERE kit='insta'", [keyA]);
    expect(raw).toEqual({ key_id: "key1", n: keyA.length, p: 0 });
  });

  it("키를 비워 보내면 새 버전 AAD로 다시 봉인해 그대로 두고, 낡은 버전은 거절", async () => {
    const kept = await store.write(A, "insta", { siteUrl: "https://hong-insta.vercel.app/app", supabaseUrl: "https://abcd1234.supabase.co" }, 1);
    expect(kept).toMatchObject({ version: 2, siteUrl: "https://hong-insta.vercel.app/app", keySaved: true });
    expect((await store.open(A, "insta"))?.serviceKey).toBe(keyA);
    expect(await store.write(A, "insta", { siteUrl: "https://a.vercel.app", supabaseUrl: null, serviceKey: null }, 1)).toBe("stale");
    expect(await store.write(A, "insta", { siteUrl: "https://a.vercel.app", supabaseUrl: null }, 2)).toBe("invalid_input");
    // 주소만 바꾸면 저장된 키를 새 주소용으로 다시 봉인하지 않는다. 행은 그대로.
    expect(await store.write(A, "insta", { siteUrl: "https://a.vercel.app", supabaseUrl: "https://other5678.supabase.co" }, 2))
      .toBe("key_needs_reentry");
    expect(await store.open(A, "insta")).toMatchObject({ version: 2, supabaseUrl: "https://abcd1234.supabase.co", serviceKey: keyA });
  });

  it("버전·주인을 몰래 바꾼 행은 열지 못한다(AAD 묶음)", async () => {
    await admin.query("UPDATE dream_gemini_credentials.devkit_sites SET version=version+10 WHERE kit='insta'");
    await expect(store.open(A, "insta")).rejects.toThrow(/unavailable/);
    await admin.query("UPDATE dream_gemini_credentials.devkit_sites SET version=version-10 WHERE kit='insta'");
    expect((await store.open(A, "insta"))?.serviceKey).toBe(keyA);
  });

  it("긴 관리자 키(암호문 256바이트 넘음)도 2048 상한 안에서 저장·열기", async () => {
    await store.write(A, "blog", { siteUrl: "https://hong-blog.vercel.app", supabaseUrl: "https://blogproj.supabase.co", serviceKey: longKey }, 0);
    expect((await store.open(A, "blog"))?.serviceKey).toBe(longKey);
  });

  it("키 고리를 돌려도(새 기본 키) 옛 키로 봉인한 행은 열리고, 다시 쓰면 새 키로 봉인", async () => {
    const rotated = createAnalysisCredentialStores(pool, ring("key2")).devkit;
    expect((await rotated.open(A, "blog"))?.serviceKey).toBe(longKey);
    const v = (await rotated.list(A)).blog!.version;
    await rotated.write(A, "blog", { siteUrl: "https://hong-blog.vercel.app", supabaseUrl: "https://blogproj.supabase.co" }, v);
    const { rows: [r] } = await admin.query("SELECT key_id FROM dream_gemini_credentials.devkit_sites WHERE kit='blog'");
    expect(r.key_id).toBe("key2");
    expect((await rotated.open(A, "blog"))?.serviceKey).toBe(longKey);
  });

  it("상태·백업 기록은 지금 버전일 때만 남고, 백업 기록은 SHA-256으로 찾는다", async () => {
    expect(await store.recordCheck(A, "insta", 1, check)).toBe(false);
    expect(await store.recordCheck(A, "insta", 2, check)).toBe(true);
    expect((await store.list(A)).insta?.lastCheck).toEqual(check);
    const id = "0b8f3c2e-1111-4a5b-8c9d-123456789abc", sha = "ab".repeat(32);
    const backup = { id, kitVersion: "v1.11", tableCounts: { insta_posts: 2 }, sha256: sha, sizeBytes: 321, storagePath: `devkit/insta/${id}.json` };
    expect(await store.recordBackup(A, "insta", 1, backup)).toBe(false);
    expect(await store.backups(A, "insta", 10)).toEqual([]);
    expect(await store.recordBackup(A, "insta", 2, backup)).toBe(true);
    expect((await store.findBackup(A, "insta", sha))).toMatchObject({ id, sizeBytes: 321, tableCounts: { insta_posts: 2 } });
    expect(await store.findBackup(A, "blog", sha)).toBeUndefined();
    expect((await store.list(A)).insta?.lastBackupAt).toMatch(/^\d{4}-/);
    const detail = await store.detail(A, "insta", 10);
    expect([detail.site?.version, detail.backups.map(b => b.id)]).toEqual([2, [id]]);
    expect(await store.detail(B, "insta", 10)).toEqual({ site: undefined, backups: [] });
    // 다시 등록(버전 증가)하면 지난 상태 기록은 지운다.
    await store.write(A, "insta", { siteUrl: "https://hong-insta.vercel.app", supabaseUrl: "https://abcd1234.supabase.co" }, 2);
    expect((await store.list(A)).insta?.lastCheck).toBeNull();
  });

  it("다른 주인에게는 아무것도 보이지 않고 열리지 않는다(행 보안)", async () => {
    await admin.query("INSERT INTO auth.users VALUES ($1) ON CONFLICT DO NOTHING", [B]);
    expect(await store.list(B)).toEqual({});
    expect(await store.open(B, "insta")).toBeUndefined();
    expect(await store.backups(B, "insta", 10)).toEqual([]);
    expect(await store.findBackup(B, "insta", "ab".repeat(32))).toBeUndefined();
    expect(await store.recordCheck(B, "insta", 3, check)).toBe(false);
  });

  it("같은 주인의 목록 읽기 여러 개는 거래 하나(연결 한 번)로 묶인다", async () => {
    let borrowed = 0;
    const counted = { connect: () => { borrowed++; return pool.connect(); } } as unknown as Pool;
    const batched = createAnalysisCredentialStores(counted, ring("key1")).devkit;
    const all = await Promise.all([batched.list(A), batched.list(A), batched.list(A)]);
    expect(all[0]).toEqual(all[2]);
    expect(Object.keys(all[0]).sort()).toEqual(["blog", "insta"]);
    expect(borrowed).toBe(1);
  });
});
