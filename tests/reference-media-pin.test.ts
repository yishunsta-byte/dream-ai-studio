// SHORTS-FFMPEG-BUILD-RECOVERY-1206: Vercel 빌드 준비가 받는 FFmpeg 고정본이 지워지지 않는 월말 빌드인지 확인한다.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("scripts/prepare-reference-media.mjs", "utf8");
const pick = (pattern: RegExp) => source.match(pattern)?.[1];

describe("FFmpeg 고정본", () => {
  it("매일 빌드가 아닌 월말 빌드 하나를 크기·SHA-256과 함께 고정한다", () => {
    const release = pick(/const release = "([^"]+)"/);
    const [, year, month, day] = release?.match(/^autobuild-(\d{4})-(\d{2})-(\d{2})-\d{2}-\d{2}$/) ?? [];
    expect(release, "release 형식").toBeTruthy();
    const lastDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
    expect(Number(day), `${release}는 월말 빌드여야 한다`).toBe(lastDay);
    expect(pick(/const base = "([^"]+)"/)).toMatch(/^ffmpeg-n8\.1\.\d+-\d+-g[0-9a-f]+-linux64-lgpl-shared-8\.1$/);
    expect(pick(/const digest = "([^"]+)"/)).toMatch(/^[0-9a-f]{64}$/);
    expect(source).toMatch(/archive\.length !== \d[\d_]+ \|\|/);
  });
});
