import "server-only";
// DEVKIT-ADMIN-1210: 배포키트 관리자 API 처리기(목록·등록·상태 확인·백업·복원).
// - 관리자만(resolveServerAuth). 쓰기는 같은 사이트 화면에서 온 JSON만 받는다(rejectForeignWrite).
// - 키트 HTTP 동안 우리 DB 연결을 잡지 않는다: open(짧은 거래)→키트 HTTP→record*(짧은 거래, version으로 낙관적 잠금).
// - 키 값은 어떤 응답에도 넣지 않는다. 백업 묶음은 서버에 두지 않고 응답 파일로 내려주며, 기록(SHA-256·행 수)만 남긴다.
// - 복원은 이 관리자 페이지가 만든 묶음(SHA-256 기록이 있는 것)만, 미리보기 → 확인 글자 → 실행 두 단계로 한다.
import { randomUUID } from "node:crypto";
import { readLimitedText, rejectForeignWrite } from "../public-showcase/admin-publication-http";
import { openRuntimeDevkitSiteStore, type DevkitSiteMeta, type DevkitSiteStore } from "../reference-analysis/analysis-credential-store";
import { createYouTubeAdminAccess, youtubeHttpDefaults, youtubeJson as json } from "../reference-analysis/youtube-credential-http";
import {
  BUNDLE_LIMITS, DEVKIT_CATALOG, DEVKIT_KITS, DevkitBundleError, isDevkitKit, parseBundle, restorePlan, serializeBundle,
  type DevkitKit,
} from "./backup-bundle";
import { devkitRestoreConfirm, devkitSiteWrite, type DevkitBackupView, type DevkitCheck, type DevkitSiteView } from "./devkit-contract";
import { KitHttpError, sendKitRequest, type KitSend } from "./kit-http";
import { KitSupabaseError, listKitTables, readKitTable, upsertKitRows, type KitTable } from "./kit-supabase";
import { checkKitSiteUrl, checkKitSupabaseUrl } from "./site-url";

type Route = { params: Promise<{ kit: string }> };

export const devkitHttpDefaults = {
  authenticate: youtubeHttpDefaults.authenticate,
  store: openRuntimeDevkitSiteStore as () => DevkitSiteStore | null,
  send: sendKitRequest as KitSend,
  env: youtubeHttpDefaults.env,
  now: () => new Date(),
};

export function siteView(kit: DevkitKit, meta: DevkitSiteMeta | undefined): DevkitSiteView {
  const c = DEVKIT_CATALOG[kit];
  return {
    kit, title: c.title, kitVersion: c.kitVersion, appVersion: c.appVersion,
    configured: meta !== undefined, version: meta?.version ?? 0, siteUrl: meta?.siteUrl ?? null, supabaseUrl: meta?.supabaseUrl ?? null,
    keySaved: meta?.keySaved ?? false, lastCheck: meta?.lastCheck ?? null, lastBackupAt: meta?.lastBackupAt ?? null,
    updatedAt: meta?.updatedAt ?? null,
  };
}

const kitErrorStatus = (code: KitSupabaseError["code"]) =>
  code === "key_rejected" ? 422 : code === "too_many_rows" || code === "too_large" ? 413 : code === "changed" ? 409
    : code === "timed_out" ? 504 : code === "blocked" ? 422 : 502;

export function createDevkitHttp(overrides: Partial<typeof devkitHttpDefaults> = {}) {
  const deps = { ...devkitHttpDefaults, ...overrides };
  const access = createYouTubeAdminAccess(deps);
  // 같은 키트에 백업·복원을 겹쳐 돌리지 않는다(이 서버 인스턴스 안). 화면도 처리 중 다시 누르기를 막는다.
  const busy = new Set<string>();

  async function withKit(route: Route, handle: (kit: DevkitKit, store: DevkitSiteStore) => Promise<Response>) {
    const { kit } = await route.params;
    if (!isDevkitKit(kit)) return json({ code: "unknown_kit" }, 404);
    const store = deps.store();
    if (!store) return json({ code: "storage_unavailable" }, 503);
    return handle(kit, store);
  }

  async function exclusive(owner: string, kit: DevkitKit, run: () => Promise<Response>) {
    const id = `${owner}:${kit}`;
    if (busy.has(id)) return json({ code: "busy" }, 409);
    busy.add(id);
    try { return await run(); } finally { busy.delete(id); }
  }

  function kitFailure(error: unknown) {
    if (error instanceof KitSupabaseError) return json({ code: error.code, ...(error.table && { table: error.table }) }, kitErrorStatus(error.code));
    if (error instanceof DevkitBundleError) return json({ code: error.code }, error.code === "too_large" ? 413 : 400);
    throw error;
  }

  async function siteCheck(siteUrl: string): Promise<Pick<DevkitCheck, "siteStatus" | "siteMs"> & { problem: DevkitCheck["code"] | null }> {
    try {
      const res = await deps.send({ method: "HEAD", url: siteUrl, timeoutMs: 6_000, maxBytes: 64 * 1024 });
      const ok = res.status >= 200 && res.status < 400;
      return { siteStatus: res.status, siteMs: res.ms, problem: ok ? null : "site_status" };
    } catch (error) {
      const code = error instanceof KitHttpError ? error.code : "unreachable";
      return { siteStatus: null, siteMs: null,
        problem: code === "blocked" ? "site_blocked" : code === "timed_out" ? "timed_out" : "site_unreachable" };
    }
  }

  return {
    list: () => access.withAdmin(async owner => {
      const store = deps.store();
      if (!store) return json({ code: "storage_unavailable" }, 503);
      const saved = await store.list(owner);
      return json({ sites: DEVKIT_KITS.map(kit => siteView(kit, saved[kit])) });
    }),

    get: (_request: Request, route: Route) => access.withAdmin(owner => withKit(route, async (kit, store) => {
      const { site: saved, backups } = await store.detail(owner, kit, 10);
      // 응답 칸은 이름으로 골라 담는다(저장 경로 등 새 칸이 생겨도 밖으로 나가지 않게).
      const view: DevkitBackupView[] = backups.map(b => ({
        id: b.id, createdAt: b.createdAt, kitVersion: b.kitVersion, sha256: b.sha256, sizeBytes: b.sizeBytes,
        tableCounts: b.tableCounts,
      }));
      return json({ site: siteView(kit, saved), backups: view });
    })),

    put: (request: Request, route: Route) => access.withJson(request, (owner, input) => withKit(route, async (kit, store) => {
      const checked = devkitSiteWrite.safeParse(input);
      if (!checked.success) return json({ code: "invalid_input" }, 400);
      const site = checkKitSiteUrl(checked.data.siteUrl);
      if (!site.ok) return json({ code: "invalid_site_url", reason: site.reason }, 400);
      let supabaseUrl: string | null = null;
      if (checked.data.supabaseUrl !== null && checked.data.supabaseUrl.trim() !== "") {
        const s = checkKitSupabaseUrl(checked.data.supabaseUrl);
        if (!s.ok) return json({ code: "invalid_supabase_url", reason: s.reason }, 400);
        supabaseUrl = s.url;
      }
      const saved = await store.write(owner, kit, { siteUrl: site.url, supabaseUrl, serviceKey: checked.data.serviceKey },
        checked.data.expectedVersion);
      if (saved === "stale") return json({ code: "stale" }, 409);
      if (saved === "invalid_input") return json({ code: "key_needs_supabase_url" }, 400);
      if (saved === "key_needs_reentry") return json({ code: "key_needs_reentry" }, 400);
      return json({ site: siteView(kit, saved) });
    })),

    check: (request: Request, route: Route) => access.withJson(request, (owner) => withKit(route, async (kit, store) => {
      const opened = await store.open(owner, kit);
      if (!opened) return json({ code: "not_registered" }, 404);
      const site = await siteCheck(opened.siteUrl);
      let problem = site.problem;
      let installed: boolean | null = null, tableCount: number | null = null;
      const checkTable = DEVKIT_CATALOG[kit].checkTable;
      if (opened.serviceKey === null || opened.supabaseUrl === null) problem ??= "key_missing";
      else {
        try {
          const tables = await listKitTables({ base: opened.supabaseUrl, key: opened.serviceKey, send: deps.send });
          tableCount = tables.length;
          installed = checkTable === null ? null : tables.some(t => t.name === checkTable);
          if (installed === false) problem ??= "not_installed";
        } catch (error) {
          const code = error instanceof KitSupabaseError ? error.code : "unreachable";
          problem ??= code === "key_rejected" ? "key_rejected" : code === "timed_out" ? "timed_out" : "supabase_unreachable";
        }
      }
      const check: DevkitCheck = { checkedAt: deps.now().toISOString(), code: problem ?? "ok", siteStatus: site.siteStatus,
        siteMs: site.siteMs, installed, tableCount };
      if (!(await store.recordCheck(owner, kit, opened.version, check))) return json({ code: "stale" }, 409);
      return json({ check });
    })),

    backup: (request: Request, route: Route) => access.withJson(request, (owner) => withKit(route, (kit, store) => exclusive(owner, kit, async () => {
      const kitVersion = DEVKIT_CATALOG[kit].kitVersion;
      if (!kitVersion) return json({ code: "no_kit_version" }, 409);
      const opened = await store.open(owner, kit);
      if (!opened) return json({ code: "not_registered" }, 404);
      if (opened.serviceKey === null || opened.supabaseUrl === null) return json({ code: "key_missing" }, 409);
      const ctx = { base: opened.supabaseUrl, key: opened.serviceKey, send: deps.send, signal: request.signal };
      let bundle: ReturnType<typeof serializeBundle>;
      const createdAt = deps.now();
      try {
        const tables = await listKitTables(ctx);
        const read: { name: string; rows: Record<string, unknown>[] }[] = [];
        for (const table of tables) read.push({ name: table.name, rows: await readKitTable(ctx, table) });
        bundle = serializeBundle({ kit, createdAt, tables: read });
      } catch (error) { return kitFailure(error); }
      const id = randomUUID();
      const recorded = await store.recordBackup(owner, kit, opened.version, {
        id, kitVersion, tableCounts: bundle.tableCounts, sha256: bundle.sha256, sizeBytes: bundle.bytes.byteLength,
        storagePath: `devkit/${kit}/${id}.json`,
      });
      if (!recorded) return json({ code: "stale" }, 409);
      const day = createdAt.toISOString().slice(0, 10);
      return new Response(new Uint8Array(bundle.bytes), { status: 200, headers: {
        "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store", "x-content-type-options": "nosniff",
        "content-disposition": `attachment; filename="devkit-${kit}-${kitVersion}-${day}-${id.slice(0, 8)}.json"`,
        "x-devkit-backup-id": id, "x-devkit-sha256": bundle.sha256,
      } });
    }))),

    restore: (request: Request, route: Route) => access.withAdmin(async owner => rejectForeignWrite(request, deps.env) ?? withKit(route, async (kit, store) => {
      const url = new URL(request.url);
      const mode = url.searchParams.get("mode");
      if (mode !== "preview" && mode !== "apply") return json({ code: "invalid_input" }, 400);
      const raw = await readLimitedText(request, BUNDLE_LIMITS.maxBytes);
      if (raw === "too-large") return json({ code: "too_large" }, 413);
      if (raw === "invalid") return json({ code: "not_json" }, 400);
      let bundle: ReturnType<typeof parseBundle>;
      try { bundle = parseBundle(Buffer.from(raw, "utf8"), kit); } catch (error) { return kitFailure(error); }
      if (mode === "apply" && (url.searchParams.get("sha256") !== bundle.sha256 || url.searchParams.get("confirm") !== devkitRestoreConfirm(kit))) {
        return json({ code: "confirm_required" }, 428);
      }
      return exclusive(owner, kit, async () => {
        const known = await store.findBackup(owner, kit, bundle.sha256);
        if (!known) return json({ code: "unknown_backup" }, 422);
        const opened = await store.open(owner, kit);
        if (!opened) return json({ code: "not_registered" }, 404);
        if (opened.serviceKey === null || opened.supabaseUrl === null) return json({ code: "key_missing" }, 409);
        const ctx = { base: opened.supabaseUrl, key: opened.serviceKey, send: deps.send, signal: request.signal };
        let live: KitTable[];
        try { live = await listKitTables(ctx); } catch (error) { return kitFailure(error); }
        const writable = live.filter(t => t.primaryKey.length > 0);
        const plan = restorePlan(bundle, writable.map(t => t.name));
        const noKey = live.filter(t => t.primaryKey.length === 0).map(t => t.name);
        const summary = { sha256: bundle.sha256, kitVersion: bundle.kitVersion, createdAt: bundle.createdAt, backupId: known.id,
          restore: plan.restore, skipped: plan.skipped, skippedNoKey: plan.skipped.filter(n => noKey.includes(n)), totalRows: plan.totalRows };
        if (mode === "preview") return json({ ...summary, confirm: devkitRestoreConfirm(kit) });
        const done: { name: string; rows: number }[] = [];
        for (const item of plan.restore) {
          const table = writable.find(t => t.name === item.name)!;
          const rows = bundle.tables.find(t => t.name === item.name)!.rows;
          try { done.push({ name: item.name, rows: await upsertKitRows(ctx, table, rows) }); }
          catch (error) {
            const code = error instanceof KitSupabaseError ? error.code : "write_failed";
            return json({ code: "restore_partial", failedTable: item.name, cause: code, done }, 502);
          }
        }
        return json({ ...summary, done });
      });
    })),
  };
}
