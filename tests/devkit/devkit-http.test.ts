import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { DevkitBackupMeta, DevkitSiteMeta, DevkitSiteStore } from "@/lib/reference-analysis/analysis-credential-store";
import type { DevkitKit } from "@/lib/devkit/backup-bundle";
import { createDevkitHttp } from "@/lib/devkit/devkit-http";
import { KitHttpError, type KitRequest, type KitResponse } from "@/lib/devkit/kit-http";

const site = "https://studio.example.invalid";
const owner = "10000000-0000-4000-8000-000000000001";
const actor = { kind: "verified", userId: owner, email: "admin@example.invalid" } as const;
const serviceKey = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJlX29ubHlfZm9yX3Rlc3Q";
const supabaseUrl = "https://kitproj123.supabase.co";
const at = new Date("2026-12-10T09:00:00.000Z");

/** 메모리 저장소: 실제 저장소처럼 version으로 낙관적 잠금을 하고, 키는 따로 보관한다. */
function memoryStore() {
  const sites = new Map<DevkitKit, DevkitSiteMeta & { serviceKey: string | null }>();
  const backups: (DevkitBackupMeta & { kit: DevkitKit })[] = [];
  const calls = { open: 0, renew: 0 };
  // 임대(0009) 흉내: 계정 하나라 키트별 한 행. clock.ms로 DB 시계를 움직이고, renewFailAfter로 연장 실패를 만든다.
  const clock = { ms: 0 };
  const lease = new Map<DevkitKit, { token: string; op: "backup" | "restore"; until: number }>();
  const faults = { acquireThrows: false, renewFailAfter: Infinity };
  const omit = <T extends object, K extends keyof T>(o: T, key: K): Omit<T, K> => {
    const copy = { ...o };
    delete copy[key];
    return copy;
  };
  const strip = (m: DevkitSiteMeta & { serviceKey: string | null }): DevkitSiteMeta => omit(m, "serviceKey");
  const store: DevkitSiteStore = {
    list: async () => Object.fromEntries([...sites].map(([k, v]) => [k, strip(v)])),
    backups: async (_o, kit, limit) => backups.filter(b => b.kit === kit).slice(-limit).reverse().map(b => omit(b, "kit")),
    detail: async (_o, kit, limit) => {
      const s = sites.get(kit);
      return { site: s && strip(s), backups: backups.filter(b => b.kit === kit).slice(-limit).reverse().map(b => omit(b, "kit")) };
    },
    findBackup: async (_o, kit, sha) => backups.find(b => b.kit === kit && b.sha256 === sha),
    open: async (_o, kit) => { calls.open++; const s = sites.get(kit); return s && { ...s }; },
    write: async (_o, kit, input, expected) => {
      const now = sites.get(kit);
      if ((now?.version ?? 0) !== expected) return "stale";
      if (input.serviceKey === undefined && now?.serviceKey && input.supabaseUrl !== null && now.supabaseUrl !== input.supabaseUrl) {
        return "key_needs_reentry";
      }
      const key = input.serviceKey === undefined ? (now?.serviceKey ?? null) : input.serviceKey;
      if (key !== null && input.supabaseUrl === null) return "invalid_input";
      const next = { version: expected + 1, siteUrl: input.siteUrl, supabaseUrl: input.supabaseUrl, keySaved: key !== null,
        lastCheck: null, lastBackupAt: null, updatedAt: at.toISOString(), serviceKey: key };
      sites.set(kit, next);
      return strip(next);
    },
    recordCheck: async (_o, kit, version, check) => {
      const s = sites.get(kit);
      if (s?.version !== version) return false;
      s.lastCheck = check; return true;
    },
    recordBackup: async (_o, kit, version, b) => {
      const s = sites.get(kit);
      if (s?.version !== version) return false;
      s.lastBackupAt = at.toISOString();
      backups.push({ ...b, kit, createdAt: at.toISOString() });
      return true;
    },
    acquireLease: async (_o, kit, op, token, ttl) => {
      if (faults.acquireThrows) throw new Error("store down");
      if (!sites.has(kit)) return "not_registered";
      const held = lease.get(kit);
      if (held && held.until > clock.ms) return { busy: { op: held.op, retryAfter: Math.max(1, Math.ceil((held.until - clock.ms) / 1000)) } };
      lease.set(kit, { token, op, until: clock.ms + ttl * 1000 });
      return "acquired";
    },
    renewLease: async (_o, kit, token, ttl) => {
      calls.renew++;
      const held = lease.get(kit);
      if (calls.renew > faults.renewFailAfter || held?.token !== token || held.until <= clock.ms) return false;
      held.until = clock.ms + ttl * 1000;
      return true;
    },
    releaseLease: async (_o, kit, token) => {
      const held = lease.get(kit);
      if (held?.token === token && held.until > clock.ms) held.until = clock.ms;
    },
  };
  return { store, sites, backups, calls, clock, lease, faults };
}

type Row = Record<string, unknown>;
/** 가짜 키트 Supabase(PostgREST 흉내): 기본 키가 있는 표 둘, 없는 표 하나. */
function fakeKit() {
  const db: Record<string, { pk: string[]; rows: Row[] }> = {
    insta_member_scheduler: { pk: ["id"], rows: Array.from({ length: 2500 }, (_, i) => ({ id: i + 1, slot: `s${i}` })) },
    insta_posts: { pk: ["id"], rows: [{ id: "a", caption: "가짜 글" }, { id: "b", caption: "둘째" }] },
    insta_logs: { pk: [], rows: [{ msg: "x" }] },
  };
  const state = { keyOk: true, siteStatus: 200, siteError: null as KitHttpError | null, growDuringRead: false };
  const seen: KitRequest[] = [];
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}): KitResponse =>
    ({ status, headers, body: Buffer.from(body === undefined ? "" : JSON.stringify(body)), ms: 12 });
  const send = async (req: KitRequest): Promise<KitResponse> => {
    seen.push(req);
    const url = new URL(req.url);
    if (url.origin !== supabaseUrl) {
      if (state.siteError) throw state.siteError;
      return reply(state.siteStatus, undefined);
    }
    if (!state.keyOk || req.headers?.apikey !== serviceKey || req.headers?.authorization !== `Bearer ${serviceKey}`) return reply(401, { message: "bad" });
    const table = url.pathname.replace("/rest/v1/", "");
    if (req.method === "GET" && table === "") {
      return reply(200, { definitions: Object.fromEntries(Object.entries(db).map(([name, t]) => [name, {
        properties: Object.fromEntries(Object.keys(t.rows[0] ?? { id: 1 }).map(c => [c, { description: t.pk.includes(c) ? "Note:\nThis is a Primary Key.<pk/>" : "x" }])),
      }])) });
    }
    const t = db[table];
    if (!t) return reply(404, {});
    if (req.method === "GET") {
      const limit = Number(url.searchParams.get("limit")), offset = Number(url.searchParams.get("offset"));
      if (url.searchParams.get("order") === null) return reply(400, {});
      const page = t.rows.slice(offset, offset + limit);
      const total = req.headers?.prefer === "count=exact" ? String(t.rows.length) : "*";
      if (state.growDuringRead && offset > 0) t.rows.push({ id: 99999, slot: "new" });
      return reply(206, page, { "content-range": `${offset}-${offset + page.length - 1}/${total}` });
    }
    if (req.method === "POST") {
      expect(req.headers?.prefer).toBe("resolution=merge-duplicates,return=minimal");
      for (const row of JSON.parse(req.body!.toString()) as Row[]) {
        const i = t.rows.findIndex(r => t.pk.every(k => r[k] === row[k]));
        if (i >= 0) t.rows[i] = row; else t.rows.push(row);
      }
      return reply(201, undefined);
    }
    return reply(405, {});
  };
  return { db, state, send, seen };
}

function setup(auth: unknown = actor) {
  const mem = memoryStore();
  const kit = fakeKit();
  const http = createDevkitHttp({ authenticate: async () => auth as typeof actor, env: { DREAM_SITE_URL: site }, store: () => mem.store,
    send: kit.send, now: () => at });
  return { mem, kit, http };
}
const route = (kit: string) => ({ params: Promise.resolve({ kit }) });
const post = (path: string, body: unknown = {}, origin = site) => new Request(site + path, {
  method: "POST", headers: { origin, host: "studio.example.invalid", "content-type": "application/json" },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const put = (input: unknown, origin = site) => new Request(site + "/api/admin/devkit/sites/insta", {
  method: "PUT", headers: { origin, host: "studio.example.invalid", "content-type": "application/json" }, body: JSON.stringify(input),
});
async function register(http: ReturnType<typeof setup>["http"]) {
  const r = await http.put(put({ expectedVersion: 0, siteUrl: "https://Hong-Insta.vercel.app/", supabaseUrl, serviceKey }), route("insta"));
  expect(r.status).toBe(200);
  return r;
}

describe("배포키트 관리자 API", () => {
  it("목록은 키트 넷을 늘 같은 순서로, 키 값 없이 돌려준다", async () => {
    const { http } = setup();
    const r = await http.list();
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    const body = await r.json();
    expect(body.sites.map((s: { kit: string }) => s.kit)).toEqual(["insta", "blog", "tistory", "threads"]);
    expect(body.sites[0]).toMatchObject({ configured: false, version: 0, kitVersion: "v1.11", keySaved: false });
  });

  it("등록: 주소를 다듬어 저장하고, 응답·목록 어디에도 키가 나오지 않는다", async () => {
    const { http, mem } = setup();
    const text = await (await register(http)).text();
    expect(text).not.toContain(serviceKey);
    expect(JSON.parse(text).site).toMatchObject({ configured: true, version: 1, siteUrl: "https://hong-insta.vercel.app", supabaseUrl, keySaved: true });
    expect(await (await http.list()).text()).not.toContain(serviceKey);
    expect(mem.sites.get("insta")?.serviceKey).toBe(serviceKey);
    // 키 칸을 비워 보내면 지금 키를 그대로 둔다.
    const keep = await http.put(put({ expectedVersion: 1, siteUrl: "https://hong-insta.vercel.app", supabaseUrl }), route("insta"));
    expect((await keep.json()).site).toMatchObject({ version: 2, keySaved: true });
    expect(mem.sites.get("insta")?.serviceKey).toBe(serviceKey);
  });

  it("등록: Supabase 주소만 바꾸면 저장된 키를 옮기지 않고 키를 다시 넣게 한다", async () => {
    const { http, mem } = setup();
    await register(http);
    const other = "https://otherproj456.supabase.co";
    const moved = await http.put(put({ expectedVersion: 1, siteUrl: "https://hong-insta.vercel.app", supabaseUrl: other }), route("insta"));
    expect([moved.status, await moved.json()]).toEqual([400, { code: "key_needs_reentry" }]);
    expect(mem.sites.get("insta")).toMatchObject({ version: 1, supabaseUrl, serviceKey });
    // 키를 지우면서 주소를 바꾸거나, 새 키를 함께 넣으면 저장된다.
    const cleared = await http.put(put({ expectedVersion: 1, siteUrl: "https://hong-insta.vercel.app", supabaseUrl: other, serviceKey: null }), route("insta"));
    expect((await cleared.json()).site).toMatchObject({ version: 2, supabaseUrl: other, keySaved: false });
    const fresh = await http.put(put({ expectedVersion: 2, siteUrl: "https://hong-insta.vercel.app", supabaseUrl, serviceKey }), route("insta"));
    expect((await fresh.json()).site).toMatchObject({ version: 3, supabaseUrl, keySaved: true });
    // 키가 없는 행은 주소만 바꿔도 된다.
    const { http: http2 } = setup();
    await http2.put(put({ expectedVersion: 0, siteUrl: "https://hong-insta.vercel.app", supabaseUrl: null }), route("insta"));
    const noKey = await http2.put(put({ expectedVersion: 1, siteUrl: "https://hong-insta.vercel.app", supabaseUrl: other }), route("insta"));
    expect((await noKey.json()).site).toMatchObject({ version: 2, supabaseUrl: other, keySaved: false });
  });

  it("등록 거절: 잘못된 주소·형식·낡은 버전·키만 있고 Supabase 주소 없음·없는 키트", async () => {
    const { http } = setup();
    const bad = async (input: unknown, kit = "insta") => {
      const r = await http.put(put(input), route(kit));
      return [r.status, await r.json()];
    };
    expect(await bad({ expectedVersion: 0, siteUrl: "http://a.vercel.app", supabaseUrl: null })).toEqual([400, { code: "invalid_site_url", reason: "not_https" }]);
    expect(await bad({ expectedVersion: 0, siteUrl: "https://10.0.0.1", supabaseUrl: null })).toEqual([400, { code: "invalid_site_url", reason: "ip_literal" }]);
    expect(await bad({ expectedVersion: 0, siteUrl: "https://a.vercel.app", supabaseUrl: "https://evil.example.com" }))
      .toEqual([400, { code: "invalid_supabase_url", reason: "not_supabase" }]);
    expect(await bad({ expectedVersion: 0, siteUrl: "https://a.vercel.app", supabaseUrl: null, serviceKey: "short" })).toEqual([400, { code: "invalid_input" }]);
    expect(await bad({ expectedVersion: 0, siteUrl: "https://a.vercel.app", supabaseUrl: null, serviceKey })).toEqual([400, { code: "key_needs_supabase_url" }]);
    expect(await bad({ expectedVersion: 0, siteUrl: "https://a.vercel.app", supabaseUrl: null }, "facebook")).toEqual([404, { code: "unknown_kit" }]);
    expect(await bad({ expectedVersion: 3, siteUrl: "https://a.vercel.app", supabaseUrl: null })).toEqual([409, { code: "stale" }]);
  });

  it("상태 확인: 사이트 응답·설치 확인 표를 보고 결과를 기록한다", async () => {
    const { http, kit, mem } = setup();
    expect((await http.check(post("/x"), route("insta"))).status).toBe(404);
    await register(http);
    const ok = await (await http.check(post("/x"), route("insta"))).json();
    expect(ok.check).toEqual({ checkedAt: at.toISOString(), code: "ok", siteStatus: 200, siteMs: 12, installed: true, tableCount: 3 });
    expect(mem.sites.get("insta")?.lastCheck?.code).toBe("ok");
    kit.state.siteStatus = 503;
    expect((await (await http.check(post("/x"), route("insta"))).json()).check.code).toBe("site_status");
    kit.state.siteStatus = 200; kit.state.siteError = new KitHttpError("blocked");
    expect((await (await http.check(post("/x"), route("insta"))).json()).check).toMatchObject({ code: "site_blocked", siteStatus: null, installed: true });
    kit.state.siteError = null; kit.state.keyOk = false;
    expect((await (await http.check(post("/x"), route("insta"))).json()).check).toMatchObject({ code: "key_rejected", installed: null });
    kit.state.keyOk = true; delete (kit.db as Record<string, unknown>).insta_member_scheduler;
    expect((await (await http.check(post("/x"), route("insta"))).json()).check).toMatchObject({ code: "not_installed", installed: false });
  });

  it("백업→데이터 변경→복원 왕복: 묶음 파일로 원래 행이 돌아온다", async () => {
    const { http, kit, mem } = setup();
    await register(http);
    const res = await http.backup(post("/x"), route("insta"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="devkit-insta-v1\.11-2026-12-10-[0-9a-f]{8}\.json"$/);
    const file = Buffer.from(await res.arrayBuffer());
    const sha = res.headers.get("x-devkit-sha256")!;
    expect(mem.backups).toHaveLength(1);
    expect(mem.backups[0]).toMatchObject({ sha256: sha, kitVersion: "v1.11", sizeBytes: file.byteLength,
      tableCounts: { insta_logs: 1, insta_member_scheduler: 2500, insta_posts: 2 } });
    expect(mem.backups[0].storagePath).toBe(`devkit/insta/${res.headers.get("x-devkit-backup-id")}.json`);
    // 쪽 넘김: 2500행 표는 1000행씩 세 번 받았다.
    expect(kit.seen.filter(r => r.url.includes("/insta_member_scheduler?")).length).toBe(3);

    kit.db.insta_posts.rows = [{ id: "a", caption: "바뀐 글" }];
    kit.db.insta_member_scheduler.rows[0] = { id: 1, slot: "망가짐" };
    const path = "/api/admin/devkit/sites/insta/restore";
    const preview = await http.restore(post(`${path}?mode=preview`, file.toString()), route("insta"));
    expect(preview.status).toBe(200);
    const p = await preview.json();
    expect(p).toMatchObject({ sha256: sha, confirm: "insta 복원", totalRows: 2502, skipped: ["insta_logs"], skippedNoKey: ["insta_logs"],
      restore: [{ name: "insta_member_scheduler", rows: 2500 }, { name: "insta_posts", rows: 2 }] });
    expect(kit.seen.some(r => r.method === "POST")).toBe(false);

    const noConfirm = await http.restore(post(`${path}?mode=apply&sha256=${sha}`, file.toString()), route("insta"));
    expect(noConfirm.status).toBe(428);
    const wrongSha = await http.restore(post(`${path}?mode=apply&sha256=${"0".repeat(64)}&confirm=${encodeURIComponent("insta 복원")}`, file.toString()), route("insta"));
    expect(wrongSha.status).toBe(428);
    expect(kit.seen.some(r => r.method === "POST")).toBe(false);

    const applied = await http.restore(post(`${path}?mode=apply&sha256=${sha}&confirm=${encodeURIComponent("insta 복원")}`, file.toString()), route("insta"));
    expect(applied.status).toBe(200);
    expect((await applied.json()).done).toEqual([{ name: "insta_member_scheduler", rows: 2500 }, { name: "insta_posts", rows: 2 }]);
    expect(kit.db.insta_posts.rows).toEqual([{ id: "a", caption: "가짜 글" }, { id: "b", caption: "둘째" }]);
    expect(kit.db.insta_member_scheduler.rows[0]).toEqual({ id: 1, slot: "s0" });
    expect(kit.db.insta_logs.rows).toEqual([{ msg: "x" }]);
    // 되넣기는 500행씩 나눠 보냈다.
    expect(kit.seen.filter(r => r.method === "POST" && r.url.includes("/insta_member_scheduler?on_conflict=id")).length).toBe(5);
  });

  it("복원 거절: 이 관리자 페이지가 만들지 않은 묶음, 다른 키트 묶음, 깨진 파일", async () => {
    const { http } = setup();
    await register(http);
    const file = Buffer.from(await (await http.backup(post("/x"), route("insta"))).arrayBuffer());
    const forged = JSON.parse(file.toString()); forged.tables[1].rows.push({ id: "z", caption: "끼워 넣음" });
    const r1 = await http.restore(post("/r?mode=preview", JSON.stringify(forged)), route("insta"));
    expect([r1.status, await r1.json()]).toEqual([422, { code: "unknown_backup" }]);
    const r2 = await http.restore(post("/r?mode=preview", file.toString()), route("blog"));
    expect([r2.status, await r2.json()]).toEqual([400, { code: "kit_mismatch" }]);
    const r3 = await http.restore(post("/r?mode=preview", "{"), route("insta"));
    expect([r3.status, await r3.json()]).toEqual([400, { code: "not_json" }]);
    const r4 = await http.restore(post("/r?mode=run", file.toString()), route("insta"));
    expect(r4.status).toBe(400);
  });

  it("백업 중 행 수가 바뀌면 묶음을 만들지 않고 기록도 남기지 않는다", async () => {
    const { http, kit, mem } = setup();
    await register(http);
    kit.state.growDuringRead = true;
    const r = await http.backup(post("/x"), route("insta"));
    expect([r.status, await r.json()]).toEqual([409, { code: "changed", table: "insta_member_scheduler" }]);
    expect(mem.backups).toHaveLength(0);
  });

  it("스레드는 백업할 키트가 없고, 키가 없으면 백업하지 않는다", async () => {
    const { http } = setup();
    expect((await http.backup(post("/x"), route("threads"))).status).toBe(409);
    await http.put(put({ expectedVersion: 0, siteUrl: "https://blog.example.com", supabaseUrl: null }), route("blog"));
    const r = await http.backup(post("/x"), route("blog"));
    expect([r.status, await r.json()]).toEqual([409, { code: "key_missing" }]);
  });

  it("같은 키트 백업을 겹쳐 돌리면 뒤엣것은 바쁨으로 거절", async () => {
    const { http } = setup();
    await register(http);
    const [a, b] = await Promise.all([http.backup(post("/x"), route("insta")), http.backup(post("/x"), route("insta"))]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });

  it("서버 인스턴스 둘이 같은 저장소를 쓰면 같은 키트 백업은 하나만 돌고, 다른 쪽은 남은 시간과 함께 바쁨", async () => {
    const { mem, kit, http } = setup();
    await register(http);
    const other = createDevkitHttp({ authenticate: async () => actor, env: { DREAM_SITE_URL: site }, store: () => mem.store,
      send: kit.send, now: () => at });
    const [a, b] = await Promise.all([http.backup(post("/x"), route("insta")), other.backup(post("/x"), route("insta"))]);
    const loser = a.status === 409 ? a : b;
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await loser.json()).toEqual({ code: "busy", op: "backup", retryAfter: 60 });
    // 끝난 임대는 풀려서 다음 실행이 바로 된다.
    expect((await other.backup(post("/x"), route("insta"))).status).toBe(200);
  });

  it("죽은 서버의 임대는 60초 뒤 만료되어 다른 서버가 이어받는다", async () => {
    const { mem, http } = setup();
    await register(http);
    mem.lease.set("insta", { token: "dead-instance", op: "restore", until: mem.clock.ms + 60_000 });
    expect(await (await http.backup(post("/x"), route("insta"))).json()).toEqual({ code: "busy", op: "restore", retryAfter: 60 });
    mem.clock.ms += 60_000;
    expect((await http.backup(post("/x"), route("insta"))).status).toBe(200);
  });

  it("백업 중 임대를 잃으면 묶음·기록을 남기지 않고 lease_lost", async () => {
    const { mem, http } = setup();
    await register(http);
    mem.faults.renewFailAfter = 1;
    const r = await http.backup(post("/x"), route("insta"));
    expect([r.status, await r.json()]).toEqual([409, { code: "lease_lost" }]);
    expect(mem.backups).toHaveLength(0);
  });

  it("복원 중 임대를 잃으면 다음 표를 쓰지 않고 끝낸 표 목록과 lease_lost", async () => {
    const { mem, kit, http } = setup();
    await register(http);
    const backup = await http.backup(post("/x"), route("insta"));
    const bundle = Buffer.from(await backup.arrayBuffer()).toString("utf8");
    const sha = backup.headers.get("x-devkit-sha256")!;
    kit.db.insta_posts.rows[0].caption = "바뀐 글";
    kit.db.insta_member_scheduler.rows[0].slot = "바뀜";
    mem.calls.renew = 0;
    mem.faults.renewFailAfter = 1;
    const r = await http.restore(post(`/r?mode=apply&sha256=${sha}&confirm=${encodeURIComponent("insta 복원")}`, bundle), route("insta"));
    const body = await r.json();
    expect(r.status).toBe(409);
    expect(body.code).toBe("lease_lost");
    expect(body.done).toHaveLength(1);
    // 첫 표(이름 순 insta_member_scheduler)만 되돌아오고 둘째 표는 손대지 않는다.
    expect(kit.db.insta_member_scheduler.rows[0].slot).toBe("s0");
    expect(kit.db.insta_posts.rows[0].caption).toBe("바뀐 글");
  });

  it("복원 미리보기는 읽기만이라 다른 작업의 임대 중에도 볼 수 있다", async () => {
    const { mem, http } = setup();
    await register(http);
    const backup = await http.backup(post("/x"), route("insta"));
    const bundle = Buffer.from(await backup.arrayBuffer()).toString("utf8");
    mem.lease.set("insta", { token: "someone", op: "backup", until: mem.clock.ms + 30_000 });
    const preview = await http.restore(post("/r?mode=preview", bundle), route("insta"));
    expect(preview.status).toBe(200);
  });

  it("임대 저장소를 못 쓰면 임대 없이 진행하지 않고 503", async () => {
    const { mem, kit, http } = setup();
    await register(http);
    mem.faults.acquireThrows = true;
    const before = kit.seen.length;
    const r = await http.backup(post("/x"), route("insta"));
    expect([r.status, await r.json()]).toEqual([503, { code: "storage_unavailable" }]);
    expect(kit.seen.length).toBe(before);
  });

  it("관리자 아님·다른 사이트에서 온 쓰기는 저장소를 열기 전에 막는다", async () => {
    const store = vi.fn(() => null);
    const local = createDevkitHttp({ authenticate: async () => ({ kind: "local" }) as never, store });
    expect((await local.list()).status).toBe(401);
    const http = createDevkitHttp({ authenticate: async () => actor, env: { DREAM_SITE_URL: site }, store });
    expect((await http.put(put({ expectedVersion: 0, siteUrl: "https://a.vercel.app", supabaseUrl: null }, "https://evil.example"), route("insta"))).status).toBe(403);
    expect((await http.restore(post("/r?mode=preview", "{}", "https://evil.example"), route("insta"))).status).toBe(403);
    expect((await http.backup(post("/x", {}, "https://evil.example"), route("insta"))).status).toBe(403);
    expect(store).not.toHaveBeenCalled();
  });

  it("키트별 GET은 최근 백업 기록을 저장 경로 없이 보여 준다", async () => {
    const { http } = setup();
    await register(http);
    await http.backup(post("/x"), route("insta"));
    const body = await (await http.get(new Request(site), route("insta"))).json();
    expect(body.backups).toHaveLength(1);
    expect(body.backups[0]).not.toHaveProperty("storagePath");
    expect(body.site.lastBackupAt).toBe(at.toISOString());
  });
});
