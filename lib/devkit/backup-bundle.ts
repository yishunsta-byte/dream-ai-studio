// 배포키트 DB 백업 묶음 형식(순수 함수). 키트 코드는 읽지 않고, 키트 Supabase의 공개 REST에서
// 받은 표 행을 그대로 담는다. 복원 전에는 키트·배포판·크기·표 이름을 서버가 다시 확인한다.
import { createHash } from "node:crypto";

export const DEVKIT_KITS = ["insta", "blog", "tistory", "threads"] as const;
export type DevkitKit = (typeof DEVKIT_KITS)[number];

export type DevkitCatalogEntry = {
  kit: DevkitKit;
  title: string;
  /** null이면 아직 배포 키트가 없다(스레드). */
  kitVersion: string | null;
  appVersion: string | null;
  /** 설치 확인 표(키트 kit.json의 checkTable). */
  checkTable: string | null;
  /** 받은 원본 ZIP SHA-256(devkit-scratch/kits-1210/originals.sha256). */
  zipSha256: string | null;
};

export const DEVKIT_CATALOG: Readonly<Record<DevkitKit, DevkitCatalogEntry>> = Object.freeze({
  insta: { kit: "insta", title: "인스타 포스팅 자동화", kitVersion: "v1.11", appVersion: "v1.74", checkTable: "insta_member_scheduler",
    zipSha256: "85169512871f5f109dc255e84d2e805be0f7326171aa2e4e930ba176cfbe9507" },
  blog: { kit: "blog", title: "블로그 포스팅 자동화", kitVersion: "v1.07", appVersion: "v1.87", checkTable: "newsblur_accounts",
    zipSha256: "fdb73b426e58614656291d0f3686635277d29ef20221e3fe540b730afc35c5d9" },
  tistory: { kit: "tistory", title: "티스토리 포스팅 자동화", kitVersion: "v1.01", appVersion: "v2.04", checkTable: "newsblur_accounts",
    zipSha256: "a13578a4317120936b52f6a43c31b1f5e38457836fae9ae2fae93468029a09a6" },
  threads: { kit: "threads", title: "스레드 포스팅 자동화", kitVersion: null, appVersion: null, checkTable: null, zipSha256: null },
});

export function isDevkitKit(value: unknown): value is DevkitKit {
  return typeof value === "string" && (DEVKIT_KITS as readonly string[]).includes(value);
}

export const BUNDLE_FORMAT = "dream-devkit-backup";
export const BUNDLE_FORMAT_VERSION = 1;
export const BUNDLE_LIMITS = Object.freeze({ maxTables: 64, maxRowsPerTable: 50_000, maxBytes: 20 * 1024 * 1024 });
const TABLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

export type BundleTable = { name: string; rows: Record<string, unknown>[] };
export type DevkitBundle = {
  format: typeof BUNDLE_FORMAT;
  formatVersion: typeof BUNDLE_FORMAT_VERSION;
  kit: DevkitKit;
  kitVersion: string;
  createdAt: string;
  tables: BundleTable[];
};
export type BundleError =
  | "too_large" | "not_json" | "format" | "kit_mismatch" | "version_mismatch" | "bad_table" | "too_many_tables"
  | "too_many_rows" | "duplicate_table" | "no_kit_version";

export class DevkitBundleError extends Error {
  constructor(readonly code: BundleError) { super(code); this.name = "DevkitBundleError"; }
}

export function isTableName(name: unknown): name is string {
  return typeof name === "string" && TABLE_NAME.test(name);
}

function isRow(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkTables(tables: unknown): BundleTable[] {
  if (!Array.isArray(tables)) throw new DevkitBundleError("format");
  if (tables.length > BUNDLE_LIMITS.maxTables) throw new DevkitBundleError("too_many_tables");
  const seen = new Set<string>();
  return tables.map((t) => {
    if (!isRow(t) || !isTableName(t.name) || !Array.isArray(t.rows) || !t.rows.every(isRow)) {
      throw new DevkitBundleError("bad_table");
    }
    if (seen.has(t.name)) throw new DevkitBundleError("duplicate_table");
    seen.add(t.name);
    if (t.rows.length > BUNDLE_LIMITS.maxRowsPerTable) throw new DevkitBundleError("too_many_rows");
    return { name: t.name, rows: t.rows };
  });
}

export type SerializedBundle = { bytes: Buffer; sha256: string; tableCounts: Record<string, number> };

/** 표 묶음을 파일로 만든다. 표는 이름 순으로 고정해 같은 내용이면 같은 SHA-256이 나온다. */
export function serializeBundle(input: { kit: DevkitKit; createdAt: Date; tables: BundleTable[] }): SerializedBundle {
  const entry = DEVKIT_CATALOG[input.kit];
  if (!entry.kitVersion) throw new DevkitBundleError("no_kit_version");
  const tables = checkTables(input.tables).slice().sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const bundle: DevkitBundle = {
    format: BUNDLE_FORMAT, formatVersion: BUNDLE_FORMAT_VERSION, kit: input.kit, kitVersion: entry.kitVersion,
    createdAt: input.createdAt.toISOString(), tables,
  };
  const bytes = Buffer.from(JSON.stringify(bundle), "utf8");
  if (bytes.byteLength > BUNDLE_LIMITS.maxBytes) throw new DevkitBundleError("too_large");
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex"), tableCounts: countsOf(tables) };
}

export function countsOf(tables: BundleTable[]): Record<string, number> {
  return Object.fromEntries(tables.map((t) => [t.name, t.rows.length]));
}

/** 올라온 묶음을 확인한다. 키트가 다르거나 배포판이 지금 등록본과 다르면 복원하지 않는다. */
export function parseBundle(bytes: Uint8Array, expectKit: DevkitKit): DevkitBundle & { sha256: string } {
  if (bytes.byteLength > BUNDLE_LIMITS.maxBytes) throw new DevkitBundleError("too_large");
  let raw: unknown;
  try { raw = JSON.parse(Buffer.from(bytes).toString("utf8")); } catch { throw new DevkitBundleError("not_json"); }
  if (!isRow(raw) || raw.format !== BUNDLE_FORMAT || raw.formatVersion !== BUNDLE_FORMAT_VERSION
      || typeof raw.createdAt !== "string" || Number.isNaN(Date.parse(raw.createdAt)) || typeof raw.kitVersion !== "string") {
    throw new DevkitBundleError("format");
  }
  if (raw.kit !== expectKit) throw new DevkitBundleError("kit_mismatch");
  if (raw.kitVersion !== DEVKIT_CATALOG[expectKit].kitVersion) throw new DevkitBundleError("version_mismatch");
  const tables = checkTables(raw.tables);
  return {
    format: BUNDLE_FORMAT, formatVersion: BUNDLE_FORMAT_VERSION, kit: expectKit, kitVersion: raw.kitVersion,
    createdAt: raw.createdAt, tables, sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

/** 복원 미리보기: 묶음 표 중 키트 DB에 지금 있는 표만 복원하고, 없는 표는 건너뛴다고 알려 준다. */
export function restorePlan(bundle: DevkitBundle, liveTables: readonly string[]) {
  const live = new Set(liveTables);
  const restore = bundle.tables.filter((t) => live.has(t.name)).map((t) => ({ name: t.name, rows: t.rows.length }));
  const skipped = bundle.tables.filter((t) => !live.has(t.name)).map((t) => t.name);
  return { restore, skipped, totalRows: restore.reduce((n, t) => n + t.rows, 0) };
}
