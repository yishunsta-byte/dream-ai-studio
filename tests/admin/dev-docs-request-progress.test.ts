import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { Project } from "@/lib/dev-docs/projects";
import { withDevDocs } from "@/lib/dev-docs/store";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const project = (controller = true): Project => ({
  id: "dream", name: "시험", admins: ["00000000-0000-4000-8000-000000000001"], root: tmpdir(), controller,
  roles: [], programs: [], documents: [],
});

type Row = [kind: string, timestamp: string, summary: string, data: Record<string, unknown>];
function controller(requests: [string, string, Record<string, unknown>][], events: Row[]) {
  const dir = mkdtempSync(join(tmpdir(), "dev-docs-progress-"));
  dirs.push(dir);
  const db = new DatabaseSync(join(dir, "controller.sqlite"));
  db.exec(`CREATE TABLE tasks(task TEXT PRIMARY KEY, state TEXT, card TEXT, receipt TEXT, priority INTEGER);
    CREATE TABLE requests(request TEXT PRIMARY KEY, status TEXT, card TEXT);
    CREATE TABLE events(sequence INTEGER PRIMARY KEY, id TEXT, timestamp TEXT, kind TEXT, task TEXT, summary TEXT, data TEXT);`);
  for (const [request, status, card] of requests) db.prepare("INSERT INTO requests VALUES (?,?,?)").run(request, status, JSON.stringify(card));
  events.forEach(([kind, timestamp, summary, data], index) =>
    db.prepare("INSERT INTO events VALUES (?,?,?,?,?,?,?)").run(index + 1, `e${index}`, timestamp, kind, null, summary, JSON.stringify(data)));
  db.close();
  return dir;
}
const card = { task: "AUDIO-1", category: "AUTHORIZATION", summary: "등록 당시 제목", scope: "등록 범위", procedure: "승인할지 알려 주세요", resume: "승인 수신" };

describe("Controller 요청의 최근 처리 기록", () => {
  it("마지막 HUMAN_ANSWER 요약을 최근 처리로 읽고 등록 당시 제목, 범위, 다음 확인과 ID는 유지한다", () => {
    const dir = controller([["HUMAN-AUDIO", "REPORTED", card]], [
      ["HUMAN_REQUEST", "2026-12-01T17:36:46.104Z", "등록 당시 제목", { request: "HUMAN-AUDIO" }],
      ["HUMAN_ANSWER", "2026-12-02T10:00:00.000Z", "첫 중간 보고", { request: "HUMAN-AUDIO", command: "CMD-1", evidence: "msg_a", resolution: "REPORTED" }],
      // 시각이 앞서도 sequence가 뒤면 최신이다.
      ["HUMAN_ANSWER", "2026-12-02T09:00:00.000Z", "8dcbb4d5 배포 완료, 남은 범위: 실분석 1회 승인",
        { request: "HUMAN-AUDIO", command: "CMD-20261202-002", evidence: "msg_b", resolution: "REPORTED" }],
      ["REQUEST_NOT_OPEN", "2026-12-03T00:00:00.000Z", "무시할 거절 기록", { request: "HUMAN-AUDIO", resolution: "VERIFIED" }],
    ]);
    const [request] = withDevDocs(project(), store => store.snapshot(), dir).requests;
    expect(request).toMatchObject({
      id: "HUMAN-AUDIO", title: "등록 당시 제목", scope: "등록 범위\n승인할지 알려 주세요", next: "승인 수신",
      status: "active", originalState: "REPORTED", evidence: "msg_b", actor: "CMD-20261202-002", source: "controller",
      created: "2026-12-01T17:36:46.104Z", updated: "2026-12-02T09:00:00.000Z",
      latest: { summary: "8dcbb4d5 배포 완료, 남은 범위: 실분석 1회 승인", at: "2026-12-02T09:00:00.000Z", resolution: "REPORTED" },
    });
  });

  it("요약이 빈 답변은 이전 최근 처리를 지우지 않는다", () => {
    const dir = controller([["HUMAN-S2", "REPORTED", card]], [
      ["HUMAN_REQUEST", "2026-12-01T00:00:00.000Z", "등록", { request: "HUMAN-S2" }],
      ["HUMAN_ANSWER", "2026-12-02T00:00:00.000Z", "배포 완료", { request: "HUMAN-S2", resolution: "REPORTED" }],
      ["HUMAN_ANSWER", "2026-12-02T01:00:00.000Z", "  ", { request: "HUMAN-S2", resolution: "DEFERRED" }],
    ]);
    const [request] = withDevDocs(project(), store => store.snapshot(), dir).requests;
    expect(request.latest).toEqual({ summary: "배포 완료", at: "2026-12-02T00:00:00.000Z", resolution: "REPORTED" });
    expect(request.updated).toBe("2026-12-02T01:00:00.000Z");
  });

  it("답변이 없는 기존 요청은 최근 처리 항목이 없고 기존 값 그대로다", () => {
    const dir = controller([["HUMAN-OPEN", "OPEN", card]], [
      ["HUMAN_REQUEST", "2026-12-01T00:00:00.000Z", "등록", { request: "HUMAN-OPEN" }],
    ]);
    const { requests } = withDevDocs(project(), store => store.snapshot(), dir);
    expect(requests).toHaveLength(1);
    expect(requests[0]).not.toHaveProperty("latest");
    expect(requests[0]).toMatchObject({ status: "open", title: "등록 당시 제목", next: "승인 수신" });
  });

  it("발행본에도 최근 처리가 들어가고 Controller가 아닌 프로젝트는 요청을 읽지 않는다", () => {
    const dir = controller([["HUMAN-PUB", "REPORTED", card]], [
      ["HUMAN_ANSWER", "2026-12-02T00:00:00.000Z", "배포 완료", { request: "HUMAN-PUB", resolution: "REPORTED" }],
    ]);
    const published = JSON.parse(JSON.stringify(withDevDocs(project(), store => store.publication(), dir)));
    expect(published.data.requests[0].latest).toEqual({ summary: "배포 완료", at: "2026-12-02T00:00:00.000Z", resolution: "REPORTED" });
    expect(withDevDocs(project(false), store => store.snapshot(), dir).requests).toEqual([]);
  });
});
