import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { queueAllowsRetry, queueProblemFromResponse } from "@/components/admin/admin-render-queue-state";

// DESIGN-RENDER-QUEUE-UI-1209: 401·미승인 403·기타 403·503을 화면에서 나눈다.
describe("렌더 대기열 응답 상태 분류", () => {
  it("401은 다시 로그인 안내", () => {
    expect(queueProblemFromResponse(401, { code: "AUTH_REQUIRED" })).toBe("login");
    expect(queueProblemFromResponse(401, null)).toBe("login");
  });

  it("403 PROJECT_READ_NOT_APPROVED는 승인 요청 안내(로그인 안내 아님)", () => {
    expect(queueProblemFromResponse(403, { code: "PROJECT_READ_NOT_APPROVED", error: "…" })).toBe("notApproved");
  });

  it("그 밖의 403과 본문을 읽지 못한 403은 권한 안내", () => {
    expect(queueProblemFromResponse(403, { code: "AUTH_FORBIDDEN" })).toBe("forbidden");
    expect(queueProblemFromResponse(403, null)).toBe("forbidden");
    expect(queueProblemFromResponse(403, "PROJECT_READ_NOT_APPROVED")).toBe("forbidden");
    expect(queueProblemFromResponse(403, { code: 403 })).toBe("forbidden");
  });

  it("503은 연결 안내, 그 밖의 실패는 일반 실패", () => {
    expect(queueProblemFromResponse(503, null)).toBe("unavailable");
    expect(queueProblemFromResponse(500, null)).toBe("failed");
    expect(queueProblemFromResponse(404, null)).toBe("failed");
  });

  it("다시 조회 단추는 다시 로그인 상태에서만 숨긴다", () => {
    expect(queueAllowsRetry("login")).toBe(false);
    for (const kind of ["loading", "notApproved", "forbidden", "unavailable", "failed", "ready"]) expect(queueAllowsRetry(kind)).toBe(true);
  });
});

describe("렌더 대기열 화면 문구", () => {
  const source = readFileSync("components/admin/admin-render-queue.tsx", "utf8");

  it("배포 환경을 단정하는 문구가 없고 내 최근 작업 수를 보여 준다", () => {
    expect(source).not.toContain("격리 환경");
    expect(source).toContain("내 최근 렌더 작업 {state.jobs.length}건");
  });

  it("로그인 링크는 다시 로그인 상태 안에만 있다", () => {
    const login = source.indexOf('state.kind === "login"');
    const link = source.indexOf('href="/admin/login"');
    const notApproved = source.indexOf('state.kind === "notApproved"');
    expect(login).toBeGreaterThan(-1);
    expect(link).toBeGreaterThan(login);
    expect(notApproved).toBeGreaterThan(link);
    expect(source.match(/\/admin\/login/g)).toHaveLength(1);
  });

  it("상태 분류는 순수 함수 하나를 거친다", () => {
    expect(source).toContain("queueProblemFromResponse(response.status, body)");
    expect(source).not.toContain('kind: "denied"');
  });
});
