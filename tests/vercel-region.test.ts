// BACKEND-REGION-ICN1-CANDIDATE-1207: 함수 실행 지역을 Supabase DB(서울 ap-northeast-2) 가까이 둔다.
// 경로별 preferredRegion은 함수 묶음을 갈라 Next 시작 런타임 누락 위험이 있어 쓰지 않는다(t169 참고).
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("Vercel 함수 지역", () => {
  it("프로젝트 전체를 서울(icn1) 한 곳에서 실행하고, 실행 시간 같은 함수 설정은 vercel.json에 두지 않는다", () => {
    const config = JSON.parse(readFileSync("vercel.json", "utf8"));
    expect(config.regions).toEqual(["icn1"]);
    expect(Object.keys(config).sort()).toEqual(["$schema", "regions"]);
  });
  it("경로별 preferredRegion을 쓰지 않는다", () => {
    const found = spawnSync("git", ["grep", "-l", "-E", "export const preferredRegion", "--", "app"], { encoding: "utf8" });
    expect(found.status, found.stdout).toBe(1);
  });
});
