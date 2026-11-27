import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  candidateDoneText, candidateMessages, classifyCandidate, classifyProjects, newCandidateRequestId, sceneCandidatePath, sendCandidate, type CandidateBody,
} from "@/components/admin/style-dna-scene-candidate-client";

// P2-02 A2 장면 후보 등록. Backend 확정 DTO(p2-02-a2-scene/report.md, 고정 53100cc0 lib/reference-analysis/style-dna-scene.ts)와 대조한다.
const recordId = "0190c0c0-0000-7000-8000-0000000000b1";
const testId = "0190c0c0-0000-7000-8000-0000000000d1";
const body: CandidateBody = { requestId: "0190c0c0-0000-7000-8000-0000000000aa", authorized: true, projectId: "0190c0c0-0000-7000-8000-000000000101",
  projectRevision: 4, sceneId: "0190c0c0-0000-7000-8000-000000000102" };
const sent = { recordId, testId, body };
const ok = { requestId: body.requestId, recordId, testId, projectId: body.projectId, sceneId: body.sceneId,
  assetId: "0190c0c0-0000-7000-8000-000000000001", versionId: "0190c0c0-0000-7000-8000-000000000002", version: 3, outcome: "created" };

describe("등록 응답 판정", () => {
  it("created는 201, replayed·existing은 200일 때만 확정한다", () => {
    expect(classifyCandidate(201, ok, sent)).toEqual({ kind: "ok", value: ok });
    for (const outcome of ["replayed", "existing"]) expect(classifyCandidate(200, { ...ok, outcome }, sent)).toEqual({ kind: "ok", value: { ...ok, outcome } });
    expect(classifyCandidate(200, ok, sent)).toEqual({ kind: "unknown" });
    expect(classifyCandidate(201, { ...ok, outcome: "existing" }, sent)).toEqual({ kind: "unknown" });
  });
  it("서버가 소문자로 돌려준 번호도 같은 요청으로 본다", () => {
    const upper = { ...sent, body: { ...body, requestId: body.requestId.toUpperCase(), projectId: body.projectId.toUpperCase() } };
    expect(classifyCandidate(201, ok, upper)).toMatchObject({ kind: "ok" });
  });
  it("응답의 번호가 보낸 것과 다르면 채택하지 않는다", () => {
    const other = "0190c0c0-0000-7000-8000-0000000000ff";
    for (const field of ["requestId", "recordId", "testId", "projectId", "sceneId"])
      expect(classifyCandidate(201, { ...ok, [field]: other }, sent), field).toEqual({ kind: "unknown" });
    expect(classifyCandidate(201, { ...ok, version: 0 }, sent)).toEqual({ kind: "unknown" });
    expect(classifyCandidate(201, null, sent)).toEqual({ kind: "unknown" });
  });
  it("409 in_progress는 열린 요청 번호를 따로 돌려준다", () => {
    expect(classifyCandidate(409, { code: "in_progress", requestId: body.requestId }, sent)).toEqual({ kind: "in_progress", requestId: body.requestId });
    expect(classifyCandidate(409, { code: "in_progress", requestId: "not-a-uuid" }, sent)).toEqual({ kind: "in_progress", requestId: null });
    expect(classifyCandidate(409, { code: "in_progress" }, sent)).toEqual({ kind: "in_progress", requestId: null });
  });
  it("확정 코드별 거절", () => {
    expect(classifyCandidate(400, { code: "invalid_input" }, sent)).toEqual({ kind: "rejected", code: "invalid_input" });
    expect(classifyCandidate(404, { code: "not_found" }, sent)).toEqual({ kind: "rejected", code: "not_found" });
    for (const code of ["original_missing", "request_conflict", "stale_project_revision", "plan_not_approved", "stage_locked", "asset_not_ready"])
      expect(classifyCandidate(409, { code }, sent)).toEqual({ kind: "rejected", code });
    expect(classifyCandidate(409, { code: "something_else" }, sent)).toEqual({ kind: "rejected", code: "conflict" });
    expect(classifyCandidate(403, {}, sent)).toEqual({ kind: "rejected", code: "forbidden" });
    expect(classifyCandidate(401, {}, sent)).toEqual({ kind: "login" });
  });
  it("503 storage_unavailable·5xx·연결 끊김은 모름(같은 번호·같은 본문으로만 다시 확인)", async () => {
    for (const status of [500, 502, 503, 504]) expect(classifyCandidate(status, { code: "storage_unavailable" }, sent)).toEqual({ kind: "unknown" });
    expect(await sendCandidate(recordId, testId, body, (() => Promise.reject(new TypeError("network"))) as typeof fetch)).toEqual({ kind: "unknown" });
  });
  it("보내는 주소와 본문(서버 strict 입력과 같은 다섯 칸)", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(ok), { status: 201 }));
    expect(await sendCandidate(recordId, testId, body, fetcher as unknown as typeof fetch)).toMatchObject({ kind: "ok" });
    const [uri, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(uri).toBe(`/api/admin/style-dna/${recordId}/tests/${testId}/scene-candidate`);
    expect([init.method, Object.keys(JSON.parse(init.body as string)).sort()]).toEqual(["POST", ["authorized", "projectId", "projectRevision", "requestId", "sceneId"]]);
    expect(sceneCandidatePath("rec/1", "test 1")).toBe("/api/admin/style-dna/rec%2F1/tests/test%201/scene-candidate");
  });
  it("모든 거절 코드에 안내가 있고 완료 문구는 새로 만들었는지 구분한다", () => {
    for (const text of Object.values(candidateMessages)) expect(text.length).toBeGreaterThan(10);
    expect(candidateMessages.asset_not_ready).toMatch(/자료가 아직 준비되지 않았어요/);
    expect(candidateDoneText({ ...ok, outcome: "created" } as never, "장면 2")).toMatch(/^장면 2에 후보 버전 3로 등록했어요\. 이미지는 비공개 자료로 저장됐어요\./);
    expect(candidateDoneText({ ...ok, outcome: "existing" } as never, "장면 2")).toMatch(/이미 장면 2의 후보 버전 3로 등록돼 있어요\(새로 만들지 않았어요\)/);
    expect(candidateDoneText({ ...ok, outcome: "replayed" } as never, "장면 2")).toMatch(/앞서 보낸 요청이 이미 처리돼/);
  });
});

describe("프로젝트 목록", () => {
  it("장면 제작 메뉴만 남긴다", () => {
    const rows = [{ id: "a", title: "쇼핑", menuId: "shopping-shorts", menuLabel: "쇼핑 쇼츠" }, { id: "b", title: "주제", menuId: "topic-shorts" }, { id: "c", title: "다른", menuId: "blog" }];
    expect(classifyProjects(200, rows)).toEqual({ kind: "ok", projects: rows.slice(0, 2) });
    expect(classifyProjects(401, null)).toEqual({ kind: "login" });
    expect(classifyProjects(200, { items: rows })).toEqual({ kind: "failed" });
  });
});

describe("요청 번호", () => {
  it("UUIDv7이고 앞 48비트가 시각이다(서버는 UUID면 받는다)", () => {
    expect(newCandidateRequestId(0x0190c0c01234, bytes => bytes.fill(0xff))).toBe("0190c0c0-1234-7fff-bfff-ffffffffffff");
    expect(z.uuidv7().safeParse(newCandidateRequestId()).success).toBe(true);
    expect(newCandidateRequestId()).not.toBe(newCandidateRequestId());
  });
});
