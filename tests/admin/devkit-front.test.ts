import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEVKIT_KITS, devkitApiPath, devkitRestoreConfirm } from "@/lib/devkit/devkit-contract";
import { applyDevkitRestore, backupDevkitSite, checkDevkitSite, devkitConfirmText, devkitKits, devkitSitesPath, previewDevkitRestore,
  readDevkitSite, readDevkitSites, saveDevkitSite } from "@/components/admin/devkit-client";
import { devkitCheckMessages, devkitFailureText } from "@/components/admin/devkit-messages";

// DEVKIT-ADMIN-FRONT-1211: 배포키트 운영 화면의 요청 모듈·문구·연결(합성 응답, 실제 서버·키트 호출 없음).
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const at = "2026-12-11T01:02:03.000Z";
const sha = "a".repeat(64);
const site = (kit: string, extra: Record<string, unknown> = {}) => ({
  kit, title: `${kit} 키트`, kitVersion: kit === "threads" ? null : "v1.11", appVersion: kit === "threads" ? null : "v1.74",
  configured: kit === "insta", version: 3, siteUrl: kit === "insta" ? "https://insta.example.com" : null,
  supabaseUrl: kit === "insta" ? "https://abc.supabase.co" : null, keySaved: kit === "insta",
  lastCheck: kit === "insta" ? { checkedAt: at, code: "ok", siteStatus: 200, siteMs: 120, installed: true, tableCount: 12 } : null,
  lastBackupAt: null, updatedAt: kit === "insta" ? at : null, ...extra,
});
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
function stubFetch(...responses: (Response | Error)[]) {
  const mock = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error("예상보다 많은 요청");
    if (next instanceof Error) throw next;
    return next;
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}
afterEach(() => { vi.unstubAllGlobals(); });

describe("서버 계약과 같은 값", () => {
  it("경로·키트 목록·확인 글자를 계약 파일에서 그대로 쓴다", () => {
    expect(devkitSitesPath).toBe(devkitApiPath);
    expect(devkitKits).toEqual(DEVKIT_KITS);
    for (const kit of DEVKIT_KITS) expect(devkitConfirmText(kit)).toBe(devkitRestoreConfirm(kit));
  });
  it("화면 파일은 lib/devkit 중 계약 파일만 가져온다(서버 전용 묶음 모듈 금지)", () => {
    for (const path of ["components/admin/devkit-client.ts", "components/admin/devkit-messages.ts", "components/admin/admin-devkit.tsx",
      "components/admin/admin-devkit-sites.tsx", "components/admin/admin-devkit-restore.tsx"]) {
      const imports = [...read(path).matchAll(/from\s+"([^"]+)"/g)].map(match => match[1]);
      expect(imports.filter(name => name.startsWith("@/lib/devkit/")).every(name => name === "@/lib/devkit/devkit-contract"), path).toBe(true);
      expect(imports.some(name => name.startsWith("node:") || name === "server-only"), path).toBe(false);
    }
    expect(read("lib/devkit/devkit-contract.ts")).not.toMatch(/from "\.\/backup-bundle"|from "node:/);
  });
});

describe("목록·상세 응답은 엄격하게 읽는다", () => {
  it("네 키트가 순서대로 오면 받는다", async () => {
    const fetch = stubFetch(json({ sites: DEVKIT_KITS.map(kit => site(kit)) }));
    const result = await readDevkitSites();
    expect(result.kind).toBe("ok");
    expect(fetch).toHaveBeenCalledWith(devkitApiPath, expect.objectContaining({ method: "GET", credentials: "same-origin", cache: "no-store" }));
  });
  it("키 값 같은 모르는 칸이 하나라도 있으면 응답 전체를 버린다", async () => {
    stubFetch(json({ sites: DEVKIT_KITS.map(kit => site(kit, kit === "insta" ? { serviceKey: "sb_secret_x" } : {})) }));
    expect(await readDevkitSites()).toEqual({ kind: "failed" });
  });
  it("키트 순서가 다르거나 http 주소면 버린다", async () => {
    stubFetch(json({ sites: [...DEVKIT_KITS].reverse().map(kit => site(kit)) }));
    expect(await readDevkitSites()).toEqual({ kind: "failed" });
    stubFetch(json({ sites: DEVKIT_KITS.map(kit => site(kit, kit === "insta" ? { siteUrl: "http://insta.example.com" } : {})) }));
    expect(await readDevkitSites()).toEqual({ kind: "failed" });
  });
  it("상세는 백업 기록 10개까지 받는다", async () => {
    const backup = { id: "b1", createdAt: at, kitVersion: "v1.11", sha256: sha, sizeBytes: 2048, tableCounts: { posts: 3 } };
    stubFetch(json({ site: site("insta"), backups: [backup] }));
    const result = await readDevkitSite("insta");
    expect(result.kind === "ok" && result.value.backups).toEqual([backup]);
    stubFetch(json({ site: site("insta"), backups: Array.from({ length: 11 }, (_, i) => ({ ...backup, id: `b${i}` })) }));
    expect(await readDevkitSite("insta")).toEqual({ kind: "failed" });
  });
});

describe("실패 구분과 문구", () => {
  it("401·403·끊김·알 수 없는 code·알려진 code를 나눈다", async () => {
    stubFetch(json({}, 401), json({}, 403), new TypeError("network"), json({ code: "mystery" }, 500), json({ code: "stale" }, 409));
    expect(await readDevkitSites()).toEqual({ kind: "login" });
    expect(await readDevkitSites()).toEqual({ kind: "forbidden" });
    expect(await readDevkitSites()).toEqual({ kind: "lost" });
    expect(await readDevkitSites()).toEqual({ kind: "failed" });
    expect(await readDevkitSites()).toEqual({ kind: "code", code: "stale", status: 409 });
  });
  it("부분 복원은 멈춘 표·되넣은 표 수·멈춘 표 일부 반영 가능성을 알려 준다", async () => {
    stubFetch(json({ code: "restore_partial", failedTable: "posts", done: [{ name: "accounts", rows: 2 }, { name: "tags", rows: 5 }] }, 502));
    const result = await applyDevkitRestore("insta", new Blob(["{}"]), sha);
    expect(result.kind).toBe("code");
    expect(devkitFailureText(result.kind === "code" ? result : { kind: "failed" }))
      .toBe("복원이 'posts' 표에서 멈췄어요. 그 앞 2개 표는 되넣었고, 'posts' 표도 일부 행이 이미 들어갔을 수 있어요. 연결 확인으로 상태를 본 뒤 다시 복원할지 정해 주세요.");
  });
  it("busy는 실행 중인 작업과 다시 해 볼 초를 알려 주고, 모르는 값은 버린다(DEVKIT-LEASE-1212)", async () => {
    stubFetch(json({ code: "busy", op: "restore", retryAfter: 42 }, 409));
    const busy = await applyDevkitRestore("insta", new Blob(["{}"]), sha);
    expect(busy).toEqual({ kind: "code", code: "busy", status: 409, extra: { op: "restore", retryAfter: 42 } });
    expect(devkitFailureText(busy.kind === "code" ? busy : { kind: "failed" })).toBe("다른 곳에서 이 키트의 복원을 실행 중이에요. 약 42초 뒤 다시 시도해 주세요.");
    expect(devkitFailureText({ kind: "code", code: "busy", status: 409, extra: { op: "backup", retryAfter: 0 } })).toBe("다른 곳에서 이 키트의 백업을 실행 중이에요. 약 1초 뒤 다시 시도해 주세요.");
    stubFetch(json({ code: "busy", op: "drop", retryAfter: 1.5 }, 409));
    const odd = await applyDevkitRestore("insta", new Blob(["{}"]), sha);
    expect(odd).toEqual({ kind: "code", code: "busy", status: 409 });
    expect(devkitFailureText(odd.kind === "code" ? odd : { kind: "failed" })).toBe("이 키트에서 다른 작업이 실행 중이에요. 끝난 뒤 다시 시도해 주세요.");
  });
  it("lease_lost는 백업(기록 없음)과 복원(되넣은 표 수·다음 표 안 씀·자동 재전송 없음)을 나눠 알린다", async () => {
    stubFetch(json({ code: "lease_lost", done: [{ name: "accounts", rows: 2 }] }, 409));
    const restore = await applyDevkitRestore("insta", new Blob(["{}"]), sha);
    expect(devkitFailureText(restore.kind === "code" ? restore : { kind: "failed" }))
      .toBe("복원하는 동안 실행 권한이 끊겨 멈췄어요. 앞의 1개 표는 되넣었고, 그다음 표부터는 쓰지 않았어요. 자동으로 다시 보내지 않았으니 연결 확인으로 상태를 본 뒤 다시 복원할지 정해 주세요.");
    expect(devkitFailureText({ kind: "code", code: "lease_lost", status: 409 }))
      .toBe("백업하는 동안 실행 권한이 끊겨 멈췄어요. 백업 파일과 기록은 만들지 않았어요. 잠시 뒤 다시 백업해 주세요.");
  });
  it("서버 code마다 일반 실패 문구가 아닌 고유 문구가 있다", () => {
    const generic = devkitFailureText({ kind: "failed" });
    const codes = ["storage_unavailable", "unknown_kit", "invalid_input", "invalid_site_url", "invalid_supabase_url", "key_needs_supabase_url", "key_needs_reentry",
      "stale", "not_registered", "key_missing", "no_kit_version", "changed", "busy", "key_rejected", "too_many_rows", "too_large", "confirm_required",
      "unknown_backup", "kit_mismatch", "version_mismatch", "not_json", "timed_out", "blocked", "unreachable", "bad_response",
      "not_installed", "supabase_unreachable", "lease_lost"];
    for (const code of codes) expect(devkitFailureText({ kind: "code", code, status: 400 }), code).not.toBe(generic);
    for (const text of Object.values(devkitCheckMessages)) expect(text.length).toBeGreaterThan(5);
  });
  it("서버가 보내는 code가 모두 화면 목록에 있다", () => {
    const server = ["lib/devkit/devkit-http.ts", "lib/devkit/kit-http.ts", "lib/devkit/kit-supabase.ts", "lib/devkit/site-url.ts", "lib/devkit/backup-bundle.ts"]
      .map(read).join("\n");
    const sent = new Set([...server.matchAll(/code:\s*"([a-z_]+)"/g)].map(match => match[1]));
    const client = read("components/admin/devkit-client.ts");
    for (const code of sent) expect(client.includes(`"${code}"`), code).toBe(true);
  });
});

describe("쓰기 요청", () => {
  it("저장: serviceKey를 빼면 본문에도 없고, null이면 지우기로 보낸다", async () => {
    const fetch = stubFetch(json({ site: site("insta") }), json({ site: site("insta") }));
    await saveDevkitSite("insta", { expectedVersion: 3, siteUrl: "https://insta.example.com", supabaseUrl: null });
    await saveDevkitSite("insta", { expectedVersion: 3, siteUrl: "https://insta.example.com", supabaseUrl: null, serviceKey: null });
    const bodies = fetch.mock.calls.map(call => JSON.parse(String((call as unknown as [string, RequestInit])[1].body)));
    expect(bodies[0]).not.toHaveProperty("serviceKey");
    expect(bodies[1]).toHaveProperty("serviceKey", null);
    expect((fetch.mock.calls[0] as unknown as [string, RequestInit])[0]).toBe(`${devkitApiPath}/insta`);
  });
  it("연결 확인 결과를 받는다", async () => {
    stubFetch(json({ check: { checkedAt: at, code: "site_status", siteStatus: 500, siteMs: 80, installed: null, tableCount: null } }));
    const result = await checkDevkitSite("blog");
    expect(result.kind === "ok" && devkitCheckMessages[result.value.code]).toBe(devkitCheckMessages.site_status);
  });
  it("백업: 머리글의 SHA-256·백업 번호·파일 이름을 읽고, 이상하면 받지 않는다", async () => {
    stubFetch(new Response("{}", { headers: { "x-devkit-sha256": sha, "x-devkit-backup-id": "b9",
      "content-disposition": 'attachment; filename="devkit-insta-v1.11-20261211.json"' } }),
    new Response("{}", { headers: { "x-devkit-sha256": "zz", "x-devkit-backup-id": "b9" } }));
    const ok = await backupDevkitSite("insta");
    expect(ok.kind === "ok" && [ok.value.fileName, ok.value.sha256, ok.value.backupId]).toEqual(["devkit-insta-v1.11-20261211.json", sha, "b9"]);
    expect(await backupDevkitSite("insta")).toEqual({ kind: "failed" });
  });
  it("복원: 미리보기와 같은 파일·SHA-256·확인 글자로 한 번만 보내고, 끊겨도 다시 보내지 않는다", async () => {
    const file = new Blob(['{"kit":"insta"}']);
    const preview = { sha256: sha, kitVersion: "v1.11", createdAt: at, backupId: "b1", restore: [{ name: "posts", rows: 2 }], skipped: [],
      skippedNoKey: [], totalRows: 2, confirm: "insta 복원" };
    const fetch = stubFetch(json(preview), new TypeError("network"));
    expect((await previewDevkitRestore("insta", file)).kind).toBe("ok");
    expect(await applyDevkitRestore("insta", file, sha)).toEqual({ kind: "lost" });
    expect(fetch).toHaveBeenCalledTimes(2);
    const [url, init] = fetch.mock.calls[1] as unknown as [string, RequestInit];
    const query = new URL(url, "https://admin.invalid").searchParams;
    expect([query.get("mode"), query.get("sha256"), query.get("confirm")]).toEqual(["apply", sha, devkitRestoreConfirm("insta")]);
    expect(init.body).toBe(file);
  });
});

describe("화면 연결(정적)", () => {
  it("/admin/devkit 페이지는 관리자 인증 뒤 배포키트 화면을 그린다", () => {
    const page = read("app/admin/devkit/page.tsx");
    expect(page).toMatch(/redirect\(adminLoginPath\(\{ next: devkitPath \}\)\)/);
    expect(page).toMatch(/robots: \{ index: false, follow: false \}/);
    expect(page).toMatch(/return <AdminDevkit email=\{auth\.email\} \/>/);
    const view = read("components/admin/admin-devkit.tsx");
    expect(view.match(/^ {2}return <SessionBoundary\b/gm)?.length).toBe(1);
    expect(view).toMatch(/<AdminHeader email=\{email\} page="devkit" \/>\s*<main id="main-content" className="content"><ProtectedContent>/);
  });
  it("메뉴는 개발 문서 관리 앞에 배포키트 운영 링크 하나를 둔다", () => {
    const nav = read("components/admin/admin-navigation.tsx");
    const devkit = nav.indexOf(">배포키트 운영</Link>"), devDocs = nav.indexOf(">개발 문서 관리</Link>");
    expect(devkit).toBeGreaterThan(0);
    expect(nav.split(">배포키트 운영</Link>").length).toBe(2);
    expect(devkit).toBeLessThan(devDocs);
    expect(nav).toMatch(/href=\{devkitPath\} aria-current=\{page === "devkit" \? "page" : undefined\} prefetch=\{false\}/);
  });
  it("관리자 키는 입력 칸에서 바로 읽고 보낸 뒤 비우며, 화면 상태에 두지 않는다", () => {
    const sites = read("components/admin/admin-devkit-sites.tsx");
    expect(sites).toMatch(/type="password" autoComplete="off"/);
    expect(sites).toMatch(/const typedKey = keyField\.current\?\.value\.trim\(\) \?\? "";\s*if \(keyField\.current\) keyField\.current\.value = "";/);
    expect(sites).not.toMatch(/useState[^\n]*(typedKey|serviceKey|secret)/i);
  });
});
