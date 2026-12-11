import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as bundle from "@/lib/devkit/backup-bundle";
import * as contract from "@/lib/devkit/devkit-contract";
import * as kits from "@/lib/devkit/devkit-kits";

const root = resolve(__dirname, "../..");

/** 화면이 가져오는 파일에서 시작해 상대 경로 가져오기를 따라가며 모든 가져오기 문자열을 모은다. */
function importGraph(entry: string) {
  const seen = new Set<string>();
  const specs: { file: string; spec: string }[] = [];
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/(?:import|export)\s[^;]*?from\s+"([^"]+)"/g)) {
      const spec = m[1];
      specs.push({ file, spec });
      if (spec.startsWith("./") || spec.startsWith("../")) walk(resolve(dirname(file), `${spec}.ts`));
      else if (spec.startsWith("@/")) walk(resolve(root, `${spec.slice(2)}.ts`));
    }
  };
  walk(resolve(root, entry));
  return { files: [...seen], specs };
}

describe("배포키트 종류 파일(화면 안전)", () => {
  it("계약 파일에서 닿는 가져오기에 node 모듈·서버 전용 파일이 없다", () => {
    const { files, specs } = importGraph("lib/devkit/devkit-contract.ts");
    expect(files.map(f => f.replace(/\\/g, "/").replace(/^.*\/lib\//, "lib/")).sort())
      .toEqual(["lib/devkit/devkit-contract.ts", "lib/devkit/devkit-kits.ts"]);
    const outside = specs.map(s => s.spec).filter(s => !s.startsWith("./") && !s.startsWith("@/"));
    expect([...new Set(outside)]).toEqual(["zod"]);
    expect(specs.some(s => s.spec.startsWith("node:"))).toBe(false);
  });

  it("종류 파일은 아무것도 가져오지 않는다", () => {
    expect(importGraph("lib/devkit/devkit-kits.ts").specs).toEqual([]);
  });

  it("세 파일이 같은 목록·카탈로그 값을 내보낸다", () => {
    expect(bundle.DEVKIT_KITS).toBe(kits.DEVKIT_KITS);
    expect(contract.DEVKIT_KITS).toBe(kits.DEVKIT_KITS);
    expect(bundle.DEVKIT_CATALOG).toBe(kits.DEVKIT_CATALOG);
    expect(contract.DEVKIT_CATALOG).toBe(kits.DEVKIT_CATALOG);
    expect(bundle.isDevkitKit).toBe(kits.isDevkitKit);
    expect(contract.devkitKit.options).toEqual([...kits.DEVKIT_KITS]);
  });

  it("카탈로그는 키트마다 한 칸이고 얼려 있다", () => {
    expect(Object.keys(kits.DEVKIT_CATALOG)).toEqual([...kits.DEVKIT_KITS]);
    for (const kit of kits.DEVKIT_KITS) expect(kits.DEVKIT_CATALOG[kit].kit).toBe(kit);
    expect(Object.isFrozen(kits.DEVKIT_CATALOG)).toBe(true);
    expect(kits.isDevkitKit("insta")).toBe(true);
    expect(kits.isDevkitKit("shorts")).toBe(false);
  });
});
