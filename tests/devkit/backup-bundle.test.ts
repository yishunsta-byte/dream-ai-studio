import { describe, expect, it } from "vitest";
import {
  BUNDLE_LIMITS, DEVKIT_CATALOG, DevkitBundleError, isDevkitKit, parseBundle, restorePlan, serializeBundle,
} from "@/lib/devkit/backup-bundle";

const at = new Date("2026-12-10T09:00:00.000Z");
const tables = [
  { name: "insta_posts", rows: [{ id: 1, caption: "가짜 글" }, { id: 2, caption: "둘째" }] },
  { name: "insta_accounts", rows: [{ id: "a" }] },
];
function code(fn: () => unknown) {
  try { fn(); } catch (e) { return e instanceof DevkitBundleError ? e.code : String(e); }
  return "통과";
}

describe("백업 묶음", () => {
  it("만들고 다시 읽으면 같은 내용·같은 SHA-256", () => {
    const s = serializeBundle({ kit: "insta", createdAt: at, tables });
    expect(s.tableCounts).toEqual({ insta_accounts: 1, insta_posts: 2 });
    const b = parseBundle(s.bytes, "insta");
    expect(b.sha256).toBe(s.sha256);
    expect(b.kitVersion).toBe("v1.11");
    expect(b.tables.map((t) => t.name)).toEqual(["insta_accounts", "insta_posts"]);
    expect(serializeBundle({ kit: "insta", createdAt: at, tables: [...tables].reverse() }).sha256).toBe(s.sha256);
  });
  it("다른 키트·다른 배포판·형식 오류는 복원 거절", () => {
    const s = serializeBundle({ kit: "blog", createdAt: at, tables: [{ name: "blog_posts", rows: [] }] });
    expect(code(() => parseBundle(s.bytes, "tistory"))).toBe("kit_mismatch");
    const old = JSON.parse(s.bytes.toString()); old.kitVersion = "v1.03";
    expect(code(() => parseBundle(Buffer.from(JSON.stringify(old)), "blog"))).toBe("version_mismatch");
    expect(code(() => parseBundle(Buffer.from("{"), "blog"))).toBe("not_json");
    expect(code(() => parseBundle(Buffer.from("{}"), "blog"))).toBe("format");
    const badName = { ...old, kitVersion: "v1.07", tables: [{ name: "public.users; drop", rows: [] }] };
    expect(code(() => parseBundle(Buffer.from(JSON.stringify(badName)), "blog"))).toBe("bad_table");
    const dup = { ...old, kitVersion: "v1.07", tables: [{ name: "a", rows: [] }, { name: "a", rows: [] }] };
    expect(code(() => parseBundle(Buffer.from(JSON.stringify(dup)), "blog"))).toBe("duplicate_table");
    const arrRow = { ...old, kitVersion: "v1.07", tables: [{ name: "a", rows: [[1]] }] };
    expect(code(() => parseBundle(Buffer.from(JSON.stringify(arrRow)), "blog"))).toBe("bad_table");
  });
  it("한도: 표 수·행 수·크기", () => {
    const many = Array.from({ length: BUNDLE_LIMITS.maxTables + 1 }, (_, i) => ({ name: `t${i}`, rows: [] }));
    expect(code(() => serializeBundle({ kit: "insta", createdAt: at, tables: many }))).toBe("too_many_tables");
    const rows = Array.from({ length: BUNDLE_LIMITS.maxRowsPerTable + 1 }, () => ({}));
    expect(code(() => serializeBundle({ kit: "insta", createdAt: at, tables: [{ name: "t", rows }] }))).toBe("too_many_rows");
    expect(code(() => parseBundle(new Uint8Array(BUNDLE_LIMITS.maxBytes + 1), "insta"))).toBe("too_large");
  });
  it("스레드는 키트가 없어 백업을 만들지 않는다", () => {
    expect(DEVKIT_CATALOG.threads.kitVersion).toBeNull();
    expect(code(() => serializeBundle({ kit: "threads", createdAt: at, tables: [] }))).toBe("no_kit_version");
  });
  it("복원 미리보기는 지금 키트 DB에 있는 표만 넣는다", () => {
    const b = parseBundle(serializeBundle({ kit: "insta", createdAt: at, tables }).bytes, "insta");
    expect(restorePlan(b, ["insta_posts", "profiles"])).toEqual({ restore: [{ name: "insta_posts", rows: 2 }], skipped: ["insta_accounts"], totalRows: 2 });
  });
  it("키트 이름 확인", () => {
    expect(["insta", "blog", "tistory", "threads"].every(isDevkitKit)).toBe(true);
    expect(isDevkitKit("facebook")).toBe(false);
  });
});
