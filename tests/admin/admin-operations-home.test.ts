import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AdminHub } from "@/components/admin/admin-hub";
import { AdminOperationsHome } from "@/components/admin/admin-operations-home";
import { PublicationHttpQueue } from "@/components/admin/publication-http-queue";
import type { PublicationList } from "@/components/admin/publication-model";

vi.mock("server-only", () => ({}));

const markup = (publications: PublicationList) => renderToStaticMarkup(createElement(AdminHub, {
  email: "admin@example.invalid", projects: { kind: "unlinked" }, home: createElement(AdminOperationsHome), review: createElement(PublicationHttpQueue, { initial: publications }),
}));
describe("관리자 홈 2안 서버 렌더", () => {
  it("/admin 기본 칸은 운영 현황 홈이고, 기존 분석 결과 공개 준비 칸과 다른 id다", () => {
    const html = markup({ kind: "closed" });
    expect(html).toMatch(/<section id="admin-home" tabindex="-1" aria-labelledby="admin-home-heading" class="[^"]*defaultPanel[^"]*">/);
    expect(html.match(/defaultPanel/g)).toHaveLength(1);
    expect(html).toContain('<h2 id="admin-home-heading" tabindex="-1">관리자 운영 현황</h2>');
    expect(html.match(/\bid="admin-analysis-results"/g)).toHaveLength(1);
    expect(html.indexOf('id="admin-home"')).toBeLessThan(html.indexOf('id="admin-project-list"'));
  });

  it("홈은 상태 카드 없이 최근 분석을 표시한다", () => {
    const html = markup({ kind: "closed" });
    const home = html.slice(html.indexOf('<section id="admin-home"'), html.indexOf('id="admin-project-list"'));
    expect(home).not.toMatch(/작업 상태|렌더 진행|재시도 필요/);
    expect(home).toContain("최근 이미지 분석 기록을 불러오고 있어요.");
    expect(home).toContain('href="#admin-analysis-results"');
    expect(readFileSync("components/admin/admin-operations-home.tsx", "utf8")).not.toContain("/api/admin/render-queue");
  });

  it("홈 부품은 시안의 예시 숫자·제목을 담지 않고, 사용자 데이터를 기록에 남기지 않는다", () => {
    const source = readFileSync("components/admin/admin-operations-home.tsx", "utf8");
    expect(source).not.toMatch(/네온 오키드|루프 사운드|사막 질주|오늘의 작업 예시|3건|2건|1건/);
    expect(source).not.toMatch(/console\./);
  });
});

describe("DESIGN-RENDER-QUEUE-UI-1209 후속: 이미지 분석 기록 칸 권한 안내", () => {
  it("권한 거절(403)은 로그인 링크 없이 권한 안내, 로그인 만료만 다시 로그인", () => {
    const source = readFileSync("components/admin/admin-operations-home.tsx", "utf8");
    const forbidden = source.split("\n").find(line => line.includes('library.kind === "forbidden"')) ?? "";
    expect(forbidden).toContain("볼 권한이 없어요");
    expect(forbidden).not.toContain("/admin/login");
    expect(source).toContain('if (outcome.kind === "forbidden") return { kind: "forbidden" };');
    expect(source).not.toContain('outcome.kind === "login" || outcome.kind === "forbidden"');
  });
});
