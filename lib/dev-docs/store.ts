import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DevDocsError, type Actor, type History, type LatestAnswer, type Operation, type Packet, type Task, type TaskState, type WorkRequest } from "./model";
import { controlDirectory, documentSource, markdownVersion, type Project } from "./projects";

type JsonRow = { data: string };
type LegacyTask = { task: string; state: string; card: string; receipt: string | null; priority: number };
type LegacyRequest = { request: string; status: string; card: string };
type LegacyEvent = { timestamp: string; kind: string; summary: string; data: string; task: string | null };
type Proof = { documentCommit?: (request: WorkRequest, commit: string) => boolean };
const decode = <T>(row?: JsonRow) => row && JSON.parse(row.data) as T;
const legacyStates: Record<string, TaskState> = {
  READY: "planned", QUEUED: "planned", RUNNING: "active", REVIEW: "review", VERIFIED: "review",
  INTEGRATED: "review", DONE: "done", CANCELLED: "cancelled", BLOCKED: "blocked", FAILED: "blocked", SEND_UNCERTAIN: "blocked",
};
const legacyRequestStates: Record<string, WorkRequest["status"]> = {
  OPEN: "open", REPORTED: "active", DEFERRED: "open", VERIFIED: "verified", ANSWERED: "verified", REJECTED: "rejected",
};
const graph: Record<TaskState, TaskState[]> = {
  planned: ["active", "blocked"], approval: [], active: ["review", "blocked"],
  review: ["active", "done", "blocked"], blocked: ["active"], done: [], cancelled: [],
};
const note = (value: unknown) => typeof value === "string" ? value : "";
const array = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const order = (a: { updated: string | null; id: string }, b: { updated: string | null; id: string }) =>
  (b.updated ?? "").localeCompare(a.updated ?? "") || a.id.localeCompare(b.id);
const revisionConflict = () => new DevDocsError(409, "다른 세션에서 갱신했습니다. 최신 상태를 다시 열어 주세요.");
const forbidden = () => new DevDocsError(403, "이 작업을 처리할 권한이 없습니다.");
const unknownTask = () => new DevDocsError(404, "이 프로젝트에서 작업을 찾을 수 없습니다.");

export function withDevDocs<T>(project: Project, run: (store: DevDocsStore) => T, directory = controlDirectory()) {
  const path = join(directory, "controller.sqlite");
  if (project.controller && !existsSync(path)) throw new DevDocsError(503, "Controller 작업 원본을 불러올 수 없습니다.");
  const db = new DatabaseSync(path);
  try { return run(new DevDocsStore(db, project)); } finally { db.close(); }
}

class DevDocsStore {
  constructor(private db: DatabaseSync, readonly project: Project) {
    db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS dev_docs_tasks(project TEXT, id TEXT, data TEXT NOT NULL, PRIMARY KEY(project,id));
      CREATE TABLE IF NOT EXISTS dev_docs_requests(project TEXT, id TEXT, data TEXT NOT NULL, PRIMARY KEY(project,id));
      CREATE TABLE IF NOT EXISTS dev_docs_history(project TEXT, event TEXT, item TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL,
        action TEXT NOT NULL, detail TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(project,event));`);
  }

  private controllerTasks() {
    if (!this.project.controller) return [];
    const rows = this.db.prepare("SELECT task,state,card,receipt,priority FROM tasks").all() as LegacyTask[];
    const events = this.db.prepare(`SELECT e.task,e.timestamp,e.kind,e.summary,e.data FROM events e
      INNER JOIN (SELECT task,max(sequence) AS sequence FROM events WHERE task IS NOT NULL GROUP BY task) last
      ON last.sequence=e.sequence`).all() as LegacyEvent[];
    const byTask = new Map(events.map(event => [event.task, event]));
    return rows.map((row): Task => {
      const card = JSON.parse(row.card) as Record<string, unknown>;
      const latest = byTask.get(row.task);
      const data = latest && JSON.parse(latest.data);
      const program = this.project.programs.find(program => program.prefix.some(prefix => row.task.startsWith(prefix)));
      const assignedRole = this.project.roles.find(item => item.label === card.role || item.id === card.role ||
        (typeof card.role === "string" && item.aliases?.includes(card.role)));
      const state = legacyStates[row.state] ?? "blocked";
      return {
        id: row.task, title: note(card.summary) || row.task, program: program?.id ?? "", role: assignedRole?.id ?? note(card.role),
        session: note(card.recipient), priority: (`P${Math.min(4, Math.max(0, row.priority ?? 2))}`) as Task["priority"],
        dependencies: array(card.dependencies), scope: [...array(card.allowedPaths), note(card.workspace)].filter(Boolean).join("\n"),
        acceptance: array(card.acceptance).join("\n"), next: note(latest?.summary) || note(card.summary), state, revision: 0,
        updated: latest?.timestamp ?? null, completedAt: state === "done" ? latest?.timestamp : undefined,
        evidence: note(data?.evidence) || note(card.reportPath) || row.receipt || undefined,
        source: "controller", originalState: row.state,
      };
    });
  }

  private controllerRequests() {
    if (!this.project.controller) return [];
    const events = this.db.prepare(`SELECT timestamp,kind,summary,data,task FROM events WHERE kind IN ('HUMAN_REQUEST','HUMAN_ANSWER')
      ORDER BY sequence`).all() as LegacyEvent[];
    const stamps = new Map<string, { created?: string; updated?: string; evidence?: string; actor?: string; latest?: LatestAnswer }>();
    for (const event of events) {
      const data = JSON.parse(event.data);
      if (typeof data.request !== "string") continue;
      const previous = stamps.get(data.request);
      // 이벤트는 sequence 순이라 마지막 HUMAN_ANSWER가 최근 처리다. 요약이 빈 답변은 이전 요약을 지우지 않는다.
      const summary = event.kind === "HUMAN_ANSWER" ? note(event.summary).trim() : "";
      const latest = summary ? { summary, at: event.timestamp, ...(note(data.resolution) && { resolution: note(data.resolution) }) } : previous?.latest;
      stamps.set(data.request, { created: previous?.created ?? event.timestamp, updated: event.timestamp, evidence: note(data.evidence),
        actor: note(data.command), ...(latest && { latest }) });
    }
    return (this.db.prepare("SELECT request,status,card FROM requests").all() as LegacyRequest[]).map((row): WorkRequest => {
      const card = JSON.parse(row.card);
      const stamp = stamps.get(row.request);
      return {
        id: row.request, task: note(card.task), type: card.category === "MANUAL_ACTION" ? "execution" : "approval", role: "admin",
        title: note(card.summary) || row.request, scope: [note(card.scope), note(card.procedure)].filter(Boolean).join("\n"), next: note(card.resume),
        status: legacyRequestStates[row.status] ?? "open", revision: 0, created: stamp?.created ?? null, updated: stamp?.updated ?? null,
        evidence: stamp?.evidence, actor: stamp?.actor, source: "controller", originalState: row.status,
        ...(stamp?.latest && { latest: stamp.latest }),
      };
    });
  }

  snapshot() {
    this.db.exec("SAVEPOINT dev_docs_snapshot");
    try { return this.readSnapshot(); }
    finally { this.db.exec("RELEASE dev_docs_snapshot"); }
  }

  publication() {
    this.db.exec("SAVEPOINT dev_docs_publication");
    try {
      const data = this.readSnapshot();
      const items = new Set([...data.tasks, ...data.requests].map(item => item.id));
      const history = Object.fromEntries([...items].map(id => [id, this.history(id)]));
      return { data, history };
    } finally {
      this.db.exec("RELEASE dev_docs_publication");
    }
  }

  private readSnapshot() {
    const tasks = [
      ...this.controllerTasks(),
      ...this.db.prepare("SELECT data FROM dev_docs_tasks WHERE project=?").all(this.project.id).map(row => decode<Task>(row as JsonRow)!),
    ];
    const requests = [
      ...this.controllerRequests(),
      ...this.db.prepare("SELECT data FROM dev_docs_requests WHERE project=?").all(this.project.id).map(row => decode<WorkRequest>(row as JsonRow)!),
    ].sort(order);
    const represented = new Set(tasks.map(task => task.id));
    for (const request of requests) {
      if (!request.task || represented.has(request.task) || request.source !== "controller" || !["open", "active"].includes(request.status)) continue;
      represented.add(request.task);
      const program = this.project.programs.find(program => program.prefix.some(prefix => request.task.startsWith(prefix)));
      tasks.push({ id: request.task, title: request.title, scope: request.scope, next: request.next, acceptance: "연결된 관리자 요청 확인",
        dependencies: [], program: program?.id ?? "", role: "admin", priority: "P2", state: request.type === "approval" ? "approval" : "blocked",
        revision: 0, updated: request.updated, source: "controller", originalState: "요청에 연결된 작업" });
    }
    tasks.sort(order);
    const waiting = new Set(requests.filter(r => r.type === "approval" && (r.status === "open" || r.status === "active")).map(r => r.task));
    for (const task of tasks) {
      if (task.source === "controller" && (task.state === "planned" || task.originalState === "BLOCKED") && waiting.has(task.id)) task.state = "approval";
    }
    return { tasks, requests, asOf: Date.now() };
  }

  history(item: string): History[] {
    const native = this.db.prepare("SELECT item,action,actor,at,detail FROM dev_docs_history WHERE project=? AND item=? ORDER BY at DESC, rowid DESC")
      .all(this.project.id, item) as History[];
    if (!this.project.controller) return native;
    const existing = this.db.prepare(`SELECT timestamp,kind,summary,data,task FROM events
      WHERE task=? OR json_extract(data,'$.request')=? ORDER BY sequence DESC LIMIT 100`).all(item, item) as LegacyEvent[];
    return [...native, ...existing.map(row => {
      const data = JSON.parse(row.data);
      return { item, action: row.kind, detail: row.summary, at: row.timestamp, actor: note(data.actor) || note(data.command) || note(data.recipient) || "Controller" };
    })].sort((a, b) => b.at.localeCompare(a.at));
  }

  private task(key: string) {
    return decode<Task>(this.db.prepare("SELECT data FROM dev_docs_tasks WHERE project=? AND id=?").get(this.project.id, key) as JsonRow | undefined);
  }

  private request(key: string) {
    return decode<WorkRequest>(this.db.prepare("SELECT data FROM dev_docs_requests WHERE project=? AND id=?").get(this.project.id, key) as JsonRow | undefined);
  }

  private saveTask(task: Task) {
    this.db.prepare("INSERT INTO dev_docs_tasks VALUES(?,?,?) ON CONFLICT(project,id) DO UPDATE SET data=excluded.data")
      .run(this.project.id, task.id, JSON.stringify(task));
  }

  private saveRequest(request: WorkRequest) {
    this.db.prepare("INSERT INTO dev_docs_requests VALUES(?,?,?) ON CONFLICT(project,id) DO UPDATE SET data=excluded.data")
      .run(this.project.id, request.id, JSON.stringify(request));
  }

  submit(packet: Packet, actor: Actor, proof: Proof = {}) {
    const { operation, event } = packet;
    const fingerprint = createHash("sha256").update(JSON.stringify([actor.id, actor.role, operation])).digest("hex");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const previous = this.db.prepare("SELECT fingerprint,result FROM dev_docs_history WHERE project=? AND event=?").get(this.project.id, event);
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw revisionConflict();
        this.db.exec("COMMIT");
        return JSON.parse(String(previous.result)) as { id: string; status: string };
      }
      const now = new Date().toISOString();
      const result = this.change(operation, actor, event, now, proof);
      const evidence = "evidence" in operation ? operation.evidence : undefined;
      const detail = [result.status, "note" in operation ? operation.note : null, evidence].filter(Boolean).join(" · ");
      const action = operation.kind === "task-assign" ? `task-${operation.action}` : operation.kind;
      this.db.prepare("INSERT INTO dev_docs_history VALUES(?,?,?,?,?,?,?,?,?)")
        .run(this.project.id, event, result.id, actor.id, now, action, detail, fingerprint, JSON.stringify(result));
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private change(op: Operation, actor: Actor, event: string, now: string, proof: Proof): { id: string; status: string } {
    if (op.kind === "task-create") {
      if (!actor.admin) throw forbidden();
      const { tasks } = this.snapshot();
      if (tasks.some(task => task.id === op.id)) throw revisionConflict();
      if (!this.project.programs.some(program => program.id === op.program) || !this.project.roles.some(role => role.id === op.role)) {
        throw new DevDocsError(400, "등록된 프로그램과 역할을 선택해 주세요.");
      }
      if (op.dependencies.some(key => !tasks.some(task => task.id === key))) throw unknownTask();
      const { kind, ...fields } = op;
      void kind;
      const assigned = this.project.roles.find(role => role.id === op.role);
      this.saveTask({ ...fields, session: fields.session ?? assigned?.session, state: "planned", source: "manual", updated: now, revision: 1 });
      return { id: op.id, status: "planned" };
    }
    if (op.kind === "request-create") {
      const linked = this.snapshot().tasks.find(task => task.id === op.task);
      if (!linked) throw unknownTask();
      if (!actor.admin && linked.role !== actor.role) throw forbidden();
      if (op.type === "approval" || op.type === "execution") {
        if (op.role !== "admin") throw new DevDocsError(400, "관리자 처리 요청은 관리자 역할로 등록해 주세요.");
      } else if (!this.project.roles.some(role => role.id === op.role)) {
        throw new DevDocsError(400, "등록된 담당 역할을 선택해 주세요.");
      }
      const id = `REQ-${event}`;
      if (this.project.controller && this.db.prepare("SELECT 1 FROM requests WHERE request=?").get(id)) throw revisionConflict();
      let status: WorkRequest["status"] = "open";
      if (op.type === "approval") {
        if (linked.source !== "manual" || !["planned", "blocked"].includes(linked.state)) throw revisionConflict();
        this.saveTask({ ...linked, state: "approval", updated: now, revision: linked.revision + 1 });
      }
      if (op.type === "proposal") {
        if (!op.document || !op.base || !op.proposed) throw new DevDocsError(400, "지침 원문 버전과 수정 내용을 입력해 주세요.");
        const source = documentSource(this.project, op.document);
        if (source.entry.role && source.entry.role !== op.role) throw forbidden();
        if (source.version !== op.base) status = "conflict";
        else if (source.version === markdownVersion(op.proposed)) throw new DevDocsError(400, "원문과 같은 내용입니다.");
      }
      this.saveRequest({ id, task: op.task, role: op.role, type: op.type, title: op.title, next: op.next, scope: op.scope,
        status, revision: 1, created: now, updated: now, requester: actor.id, source: "manual",
        document: op.type === "proposal" ? op.document : undefined, base: op.type === "proposal" ? op.base : undefined,
        proposed: op.type === "proposal" ? op.proposed : undefined,
      });
      return { id, status };
    }
    if (op.kind === "request-move") {
      const current = this.request(op.id);
      if (!current) throw new DevDocsError(404, "처리할 요청을 찾을 수 없습니다.");
      if (!actor.admin && actor.role !== current.role) throw forbidden();
      if (!actor.admin && ["approval", "execution"].includes(current.type)) throw forbidden();
      if (op.revision !== current.revision || !["open", "active"].includes(current.status) || (op.action === "start" && current.status !== "open")) throw revisionConflict();
      let status: WorkRequest["status"] = op.action === "verify" ? "verified" : op.action === "reject" ? "rejected" : "active";
      if (current.type === "proposal" && op.action !== "reject") {
        const source = documentSource(this.project, current.document!);
        if (op.action === "start" && source.version !== current.base) status = "conflict";
        if (op.action === "verify") {
          if (current.status !== "active" || !proof.documentCommit) throw new DevDocsError(409, "담당 세션 CLI에서 기준 버전과 반영 커밋을 검증해 주세요.");
          if (source.version !== markdownVersion(current.proposed!) || !proof.documentCommit(current, op.evidence)) status = "conflict";
        }
      }
      if (current.type === "approval" && op.action !== "start") {
        const task = this.task(current.task);
        if (!task || task.state !== "approval") throw revisionConflict();
        this.saveTask({ ...task, state: status === "verified" ? "planned" : "blocked", next: op.evidence, updated: now, revision: task.revision + 1 });
      }
      this.saveRequest({ ...current, status, revision: current.revision + 1, evidence: op.evidence, updated: now, actor: actor.id });
      return { id: op.id, status };
    }
    const task = this.task(op.id);
    if (!task) throw unknownTask();
    if (task.revision !== op.revision) throw revisionConflict();
    if (op.kind === "task-assign") {
      if (!actor.admin && (actor.role !== task.role || op.action !== "accept")) throw forbidden();
      const next = !task.assignedAt ? "assign" : !task.deliveredAt ? "deliver" : !task.acceptedAt ? "accept" : null;
      if (task.state !== "planned" || op.action !== next) throw revisionConflict();
      if (op.action === "assign" && !op.session && !task.session) throw new DevDocsError(400, "기록할 실제 세션을 입력해 주세요.");
      const assignment = op.action === "assign" ? { assignedAt: now, session: op.session ?? task.session }
        : op.action === "deliver" ? { deliveredAt: now } : { acceptedAt: now };
      this.saveTask({ ...task, ...assignment, revision: task.revision + 1, updated: now });
      return { id: task.id, status: op.action };
    }
    if (!actor.admin && (actor.role !== task.role || op.kind === "deployment" || op.state === "done")) throw forbidden();
    if (op.kind === "deployment") {
      if (task.state !== "done") throw new DevDocsError(409, "완료된 작업에서 배포 상태를 기록할 수 있습니다.");
      this.saveTask({ ...task, revision: task.revision + 1, updated: now, deployment: { state: op.deployment, version: op.version, evidence: op.evidence, at: now } });
      return { id: task.id, status: op.deployment };
    }
    if (!graph[task.state].includes(op.state)) throw revisionConflict();
    const { tasks, requests } = this.snapshot();
    if (op.state === "active") {
      const approval = requests.find(request => request.task === task.id && request.type === "approval");
      if (task.dependencies.some(key => !tasks.some(item => item.id === key && item.state === "done")) || (approval && approval.status !== "verified")) {
        throw new DevDocsError(409, "선행 작업 또는 승인을 확인해 주세요.");
      }
      if (task.assignedAt && !task.acceptedAt) throw new DevDocsError(409, "담당 세션의 작업 수락을 기록해 주세요.");
    }
    if ((op.state === "review" || op.state === "done") && !op.evidence) throw new DevDocsError(400, "검수 또는 완료 근거를 입력해 주세요.");
    this.saveTask({ ...task, state: op.state, next: op.note, revision: task.revision + 1, updated: now,
      startedAt: task.startedAt ?? (op.state === "active" ? now : undefined),
      completedAt: op.state === "done" ? now : undefined, evidence: op.evidence ?? task.evidence });
    return { id: task.id, status: op.state };
  }
}
