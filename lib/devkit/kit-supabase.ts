import "server-only";
// 키트 Supabase 공개 REST(PostgREST) 다루기. 키트 코드를 읽지 않고, 실행 중에 /rest/v1/ 목록에서 표·기본 키를 받는다.
// 읽기는 기본 키 순서로 쪽 단위로 받고, 처음 센 행 수와 끝에 받은 행 수가 다르면(백업 중 데이터가 바뀜) 실패로 본다.
// 되넣기는 기본 키가 있는 표만 merge-duplicates(있으면 고치고 없으면 넣기)로 한다. 지우기는 하지 않는다.
import { BUNDLE_LIMITS, isTableName } from "./backup-bundle";
import { KitHttpError, type KitSend } from "./kit-http";

export type KitTable = { name: string; primaryKey: string[]; columns: string[] };
export type KitSupabaseCode =
  | "key_rejected" | "unreachable" | "timed_out" | "blocked" | "bad_response" | "too_many_rows" | "too_large" | "changed" | "write_failed";
export class KitSupabaseError extends Error {
  constructor(readonly code: KitSupabaseCode, readonly table?: string) { super(code); this.name = "KitSupabaseError"; }
}

export const KIT_PAGE_ROWS = 1000;
export const KIT_WRITE_ROWS = 500;
const TIMEOUT_MS = 8_000;
const COLUMN_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;

type Ctx = { base: string; key: string; send: KitSend; signal?: AbortSignal };
const authHeaders = (key: string) => ({ apikey: key, authorization: `Bearer ${key}` });

async function call(ctx: Ctx, method: "GET" | "POST", path: string, headers: Record<string, string>, maxBytes: number, body?: Buffer) {
  try {
    const res = await ctx.send({ method, url: ctx.base + path, headers: { ...authHeaders(ctx.key), ...headers }, body,
      timeoutMs: TIMEOUT_MS, maxBytes, signal: ctx.signal });
    if (res.status === 401 || res.status === 403) throw new KitSupabaseError("key_rejected");
    return res;
  } catch (error) {
    if (error instanceof KitSupabaseError) throw error;
    if (error instanceof KitHttpError) throw new KitSupabaseError(error.code === "too_large" ? "too_large" : error.code);
    throw new KitSupabaseError("unreachable");
  }
}

function json(body: Buffer): unknown {
  try { return JSON.parse(body.toString("utf8")); } catch { throw new KitSupabaseError("bad_response"); }
}

/** 키트 DB 공개 표 목록과 표마다 기본 키 열(이름 순). */
export async function listKitTables(ctx: Ctx): Promise<KitTable[]> {
  const res = await call(ctx, "GET", "/rest/v1/", { accept: "application/openapi+json" }, 4 * 1024 * 1024);
  if (res.status !== 200) throw new KitSupabaseError("bad_response");
  const doc = json(res.body) as { definitions?: Record<string, { properties?: Record<string, { description?: unknown }> }> };
  if (typeof doc !== "object" || doc === null || typeof doc.definitions !== "object" || doc.definitions === null) {
    throw new KitSupabaseError("bad_response");
  }
  const tables: KitTable[] = [];
  for (const [name, def] of Object.entries(doc.definitions)) {
    if (!isTableName(name) || typeof def?.properties !== "object" || def.properties === null) continue;
    const columns = Object.keys(def.properties).filter((c) => COLUMN_NAME.test(c));
    const primaryKey = columns.filter((c) => {
      const d = def.properties![c]?.description;
      return typeof d === "string" && d.includes("<pk/>");
    });
    tables.push({ name, primaryKey, columns });
  }
  if (tables.length > BUNDLE_LIMITS.maxTables) throw new KitSupabaseError("too_many_rows");
  return tables.sort((a, b) => (a.name < b.name ? -1 : 1));
}

function totalOf(contentRange: string | undefined): number | null {
  const m = contentRange?.match(/\/(\d+)$/);
  return m ? Number(m[1]) : null;
}

/** 표 한 개 전체를 기본 키 순서로 받는다. 기본 키가 없으면 모든 열 순서로 받는다. */
export async function readKitTable(ctx: Ctx, table: KitTable): Promise<Record<string, unknown>[]> {
  if (!isTableName(table.name)) throw new KitSupabaseError("bad_response");
  const orderCols = (table.primaryKey.length > 0 ? table.primaryKey : table.columns).slice(0, 16);
  const order = orderCols.length > 0 ? `&order=${orderCols.map((c) => `${c}.asc`).join(",")}` : "";
  const rows: Record<string, unknown>[] = [];
  let expected: number | null = null;
  for (let offset = 0; ; offset += KIT_PAGE_ROWS) {
    const res = await call(ctx, "GET", `/rest/v1/${table.name}?select=*${order}&limit=${KIT_PAGE_ROWS}&offset=${offset}`,
      { accept: "application/json", ...(offset === 0 && { prefer: "count=exact" }) }, 8 * 1024 * 1024);
    if (res.status !== 200 && res.status !== 206) throw new KitSupabaseError("bad_response", table.name);
    if (offset === 0) {
      expected = totalOf(res.headers["content-range"]);
      if (expected === null) throw new KitSupabaseError("bad_response", table.name);
      if (expected > BUNDLE_LIMITS.maxRowsPerTable) throw new KitSupabaseError("too_many_rows", table.name);
    }
    const page = json(res.body);
    if (!Array.isArray(page) || !page.every((r) => typeof r === "object" && r !== null && !Array.isArray(r))) {
      throw new KitSupabaseError("bad_response", table.name);
    }
    rows.push(...(page as Record<string, unknown>[]));
    if (rows.length > BUNDLE_LIMITS.maxRowsPerTable) throw new KitSupabaseError("too_many_rows", table.name);
    if (page.length < KIT_PAGE_ROWS) break;
  }
  if (rows.length !== expected) throw new KitSupabaseError("changed", table.name);
  return rows;
}

/** 행을 키트 DB 표에 되넣는다(있으면 고치고 없으면 넣기). 기본 키가 없는 표는 부르는 쪽이 미리 뺀다. */
export async function upsertKitRows(ctx: Ctx, table: KitTable, rows: Record<string, unknown>[]): Promise<number> {
  if (!isTableName(table.name) || table.primaryKey.length === 0) throw new KitSupabaseError("write_failed", table.name);
  let written = 0;
  for (let i = 0; i < rows.length; i += KIT_WRITE_ROWS) {
    const chunk = rows.slice(i, i + KIT_WRITE_ROWS);
    const res = await call(ctx, "POST", `/rest/v1/${table.name}?on_conflict=${table.primaryKey.join(",")}`, {
      "content-type": "application/json", prefer: "resolution=merge-duplicates,return=minimal",
    }, 64 * 1024, Buffer.from(JSON.stringify(chunk), "utf8"));
    if (res.status !== 201 && res.status !== 204 && res.status !== 200) throw new KitSupabaseError("write_failed", table.name);
    written += chunk.length;
  }
  return written;
}
