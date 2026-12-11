import Link from "next/link";
import type { ReactNode } from "react";
import { ProtectedContent, SessionBoundary } from "@/components/auth/session-boundary";
import { Card, StatusPill } from "@/components/ui/primitives";
import { answerLabels, applyFilters, byTab, deployLabels, devDocsPath, requestLabels, requestStates, tabs, taskLabels,
  type Filters, type History, type Tab, type Task, type WorkRequest } from "@/lib/dev-docs/model";
import type { DocumentSource, ProjectView } from "@/lib/dev-docs/projects";
import { readDocument, readHistory, readWork, type DevDocsAccess } from "@/lib/dev-docs/read";
import { DevCommand, Field } from "./admin-dev-docs-form";
import { AdminHeader } from "./admin-header";
import styles from "./admin-dev-docs.module.css";
import admin from "./admin.module.css";

export type DevDocsQuery = Filters & { project?: string; task?: string; request?: string; doc?: string; group?: string; section?: string };
const pairs = (record: Record<string, string>) => Object.entries(record).map(([value, label]) => ({ value, label }));
const named = (items: { id: string; label: string }[]) => items.map(({ id, label }) => ({ value: id, label }));
const label = (items: { id: string; label: string }[], id: string) => items.find(item => item.id === id)?.label || id || "미등록";
const roleLabel = (project: ProjectView, id: string) => id === "admin" ? "관리자" : label(project.roles, id);
const path = (tab: Tab, project: string, query: DevDocsQuery = {}) =>
  `${devDocsPath}/${tab}?${new URLSearchParams({ project, ...query })}`;
const time = (iso?: string | null) => iso ? new Intl.DateTimeFormat("ko-KR", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul",
}).format(new Date(iso)) : "기록 없음";
const historyLabels: Record<string, string> = {
  "task-create": "계획 등록", "task-move": "작업 상태 갱신", "deployment": "배포 상태 갱신", "request-create": "요청 등록",
  "task-assign": "팀 배정", "task-deliver": "전달 기록", "task-accept": "담당 수락",
  "request-move": "요청 처리", HUMAN_REQUEST: "관리자 요청", HUMAN_ANSWER: "관리자 답변",
};

function Facts({ items }: { items: [string, ReactNode][] }) {
  return <dl className={styles.description}>{items.map(([heading, value]) =>
    <div key={heading} style={{ display: "contents" }}><dt>{heading}</dt><dd className={styles.plain}>{value || "—"}</dd></div>)}</dl>;
}
function Entries({ entries }: { entries: History[] }) {
  return <details><summary>처리 이력 ({entries.length})</summary>
    {entries.length ? <ol className={styles.list}>{entries.map((entry, i) => <li key={i}>
      <strong>{historyLabels[entry.action] ?? entry.action}</strong> <span className={styles.meta}>{entry.actor} · {time(entry.at)}</span>
      <p className={styles.plain}>{entry.detail}</p>
    </li>)}</ol> : <p>처리 이력이 없습니다.</p>}</details>;
}

function TaskList({ tasks, project, tab, filters }: { tasks: Task[]; project: ProjectView; tab: Tab; filters: Filters }) {
  if (!tasks.length) return <p role="status">조건에 맞는 작업이 없습니다.</p>;
  return <ul className={styles.list}>{tasks.map(task => <li key={task.id}>
    <div className={styles.row}>
      <Link href={path(tab, project.id, { ...filters, task: task.id })} prefetch={false}>{task.id} · {task.title}</Link>
      <StatusPill status={task.state === "done" ? "done" : task.state === "approval" ? "approval" : task.state === "blocked" ? "warning" : "running"}>{taskLabels[task.state]}</StatusPill>
    </div>
    <span className={styles.meta}>{roleLabel(project, task.role)} · {label(project.programs, task.program)} · {task.priority} · {time(task.updated)}
      {task.state === "done" && ` · ${task.deployment ? deployLabels[task.deployment.state] : "배포 기록 없음"}`}</span>
    {task.state === "blocked" && <p className={styles.plain}>{task.next}</p>}
  </li>)}</ul>;
}
function TaskFilters({ project, tab, query }: { project: ProjectView; tab: Tab; query: DevDocsQuery }) {
  return <form className={styles.grid} action={`${devDocsPath}/${tab}`}>
    <input type="hidden" name="project" value={project.id} />
    <Field name="q" label="작업 ID 또는 제목" value={query.q} optional />
    <Field name="role" label="담당 역할" value={query.role} options={named(project.roles)} optional />
    <Field name="program" label="프로그램" value={query.program} options={named(project.programs)} optional />
    {tab === "active" && <Field name="state" label="상태" value={query.state}
      options={pairs({ active: "진행 중", review: "검수 대기", blocked: "차단" })} optional />}
    <Field name="days" label="갱신 기간" value={query.days} options={pairs({ 7: "최근 7일", 30: "최근 30일" })} optional />
    <div className={styles.actions}><button>필터 적용</button><Link href={path(tab, project.id)} prefetch={false}>초기화</Link></div>
  </form>;
}
function NewTask({ project }: { project: ProjectView }) {
  return <details><summary>예정 작업 등록</summary>
    {project.roles.length && project.programs.length ? <DevCommand project={project.id} kind="task-create" label="작업 등록"
      destination={path("planned", project.id, { task: "{id}" }).replace("%7Bid%7D", "{id}")}>
      <div className={styles.grid}>
        <Field name="id" label="작업 ID" /><Field name="title" label="제목" />
        <Field name="program" label="프로그램" options={named(project.programs)} />
        <Field name="role" label="담당 예정 역할" options={named(project.roles)} />
        <Field name="session" label="세션 (선택)" optional />
        <Field name="priority" label="우선순위" options={pairs({ P0: "P0", P1: "P1", P2: "P2", P3: "P3", P4: "P4" })} value="P2" />
        <Field name="dependencies" label="선행 작업 ID (쉼표로 구분)" optional />
      </div>
      <Field name="scope" label="허용 파일과 실행 범위" area /><Field name="acceptance" label="검수 및 완료 조건" area />
      <Field name="next" label="다음 첫 단계" area />
    </DevCommand> : <p>프로젝트 등록 파일에 역할과 프로그램을 추가하면 작업을 등록할 수 있습니다.</p>}
  </details>;
}
const choices: Partial<Record<Task["state"], [string, string][]>> = {
  planned: [["active", "착수"], ["blocked", "차단"]],
  active: [["review", "검수 요청"], ["blocked", "차단"]],
  review: [["done", "검수 완료"], ["active", "수정 재개"], ["blocked", "차단"]],
  blocked: [["active", "재개"]],
};

function RequestForm({ project, task, document }: { project: ProjectView; task?: Task; document?: DocumentSource }) {
  if (document) return <DevCommand project={project.id} kind="request-create" label="수정안 등록"
    fixed={{ type: "proposal", document: document.entry.id, base: document.version, ...(document.entry.role ? { role: document.entry.role } : {}) }}
    destination={path("requests", project.id, { request: "{id}" }).replace("%7Bid%7D", "{id}")}>
    <Field name="task" label="연결 작업 ID" />
    {!document.entry.role && <Field name="role" label="담당 역할" options={named(project.roles)} />}
    <Field name="title" label="수정안 제목" /><Field name="scope" label="변경할 줄과 메모" area />
    <Field name="next" label="반영 결과 확인 조건" /><Field name="proposed" label="제안하는 전체 Markdown" value={document.content.length <= 65536 ? document.content : ""} area />
  </DevCommand>;
  if (!task) return null;
  const options = [["execution", "관리자 직접 실행"], ["memo", "역할 메모"]];
  if (task.source === "manual" && ["planned", "blocked"].includes(task.state)) options.unshift(["approval", "승인"]);
  return <DevCommand project={project.id} kind="request-create" label="요청 등록" fixed={{ task: task.id }}
    destination={path("requests", project.id, { request: "{id}" }).replace("%7Bid%7D", "{id}")}>
    <Field name="type" label="요청 유형" options={options.map(([value, label]) => ({ value, label }))} />
    <Field name="role" label="처리 역할" options={[{ value: "admin", label: "관리자" }, ...named(project.roles).filter(r => r.value !== "admin")]} value="admin" />
    <Field name="title" label="요청 제목" />
    <Field name="scope" label="실행 범위와 대상 환경" area /><Field name="next" label="선행 조건과 결과 확인 방법" area />
  </DevCommand>;
}
function TaskDetail({ project, task, requests, entries, writable }: { project: ProjectView; task: Task; requests: WorkRequest[]; entries: History[]; writable: boolean }) {
  const handoff = !task.assignedAt ? { action: "assign", label: "배정 기록" }
    : !task.deliveredAt ? { action: "deliver", label: "전달 기록" }
      : !task.acceptedAt ? { action: "accept", label: "수락 기록" } : null;
  return <Card className={styles.panel}>
    <h2>{task.id} · {task.title}</h2>
    <Facts items={[
      ["상태", taskLabels[task.state]], ["담당 역할·세션", [roleLabel(project, task.role), task.session].filter(Boolean).join(" · ")],
      ["프로그램", label(project.programs, task.program)], ["우선순위", task.priority], ["작업 범위", task.scope], ["검수 기준", task.acceptance],
      ["선행 작업", task.dependencies.length ? <span className={styles.row}>{task.dependencies.map(id => <Link key={id} href={path("overview", project.id, { task: id })}>{id}</Link>)}</span> : "없음"],
      ["다음 단계", task.next], ["마지막 갱신", time(task.updated)],
      ...(task.assignedAt ? [["배정·전달·수락", [task.assignedAt, task.deliveredAt, task.acceptedAt].map(time).join(" · ")] as [string, ReactNode]] : []),
      ...(task.startedAt ? [["실제 착수", time(task.startedAt)] as [string, ReactNode]] : []),
      ["결과 근거", task.evidence], ...(task.state === "done" ? [
        ["완료일", time(task.completedAt)], ["배포", task.deployment ? `${deployLabels[task.deployment.state]} · ${task.deployment.version} · ${task.deployment.evidence}` : "배포 기록 없음"],
      ] as [string, ReactNode][] : []), ["상태 원본", task.source === "controller" ? `Controller · ${task.originalState}` : "개발 문서 관리"],
    ]} />
    {requests.length > 0 && <p className={styles.row}>연결 요청 {requests.map(r => <Link key={r.id} href={path("requests", project.id, { request: r.id })}>{r.id} · {requestStates[r.status]}</Link>)}</p>}
    <Entries entries={entries} />
    {writable && task.source === "manual" && task.state === "planned" && handoff && <details><summary>{handoff.label}</summary>
      <DevCommand key={task.revision} project={project.id} kind="task-assign" label={handoff.label}
        fixed={{ id: task.id, revision: task.revision, action: handoff.action }}>
        {handoff.action === "assign" && <Field name="session" label="실제 작업 세션" value={task.session} />}
        <Field name="evidence" label="배정·전달·수락 근거" />
      </DevCommand>
    </details>}
    {writable && task.source === "manual" && choices[task.state] && <details><summary>진행 상태 기록</summary>
      <DevCommand key={task.revision} project={project.id} kind="task-move" label="상태 저장" fixed={{ id: task.id, revision: task.revision }}>
        <Field name="state" label="다음 상태" options={choices[task.state]!.map(([value, label]) => ({ value, label }))} />
        <Field name="note" label="착수·차단·후속 사유" area />
        <Field name="evidence" label="검수·완료 근거 (해당 시 필수)" optional />
      </DevCommand>
    </details>}
    {writable && task.source === "manual" && task.state === "done" && <details><summary>배포 상태 기록</summary>
      <DevCommand key={task.revision} project={project.id} kind="deployment" label="배포 기록 저장" fixed={{ id: task.id, revision: task.revision }}>
        <Field name="deployment" label="배포 상태" options={pairs(deployLabels)} /><Field name="version" label="버전 또는 커밋" />
        <Field name="evidence" label="배포 또는 미배포 근거" />
      </DevCommand>
    </details>}
    {writable && <details><summary>연결 요청 등록</summary><RequestForm project={project} task={task} /></details>}
  </Card>;
}
function latestAnswer({ summary, at, resolution }: NonNullable<WorkRequest["latest"]>) {
  const label = resolution && Object.hasOwn(answerLabels, resolution) ? answerLabels[resolution as keyof typeof answerLabels] : "관리자 답변";
  return `${label} · ${time(at)}\n${summary}`;
}
function RequestDetail({ project, request, entries, writable }: { project: ProjectView; request: WorkRequest; entries: History[]; writable: boolean }) {
  return <Card className={styles.panel}>
    <h2>{request.title}</h2>
    <Facts items={[
      ...(request.latest ? [["최근 처리", latestAnswer(request.latest)]] as [string, ReactNode][] : []),
      ["요청 ID", request.id], ["연결 작업", <Link href={path("overview", project.id, { task: request.task })}>{request.task}</Link>],
      ["유형", requestLabels[request.type]], ["상태", requestStates[request.status]], ["처리 역할", roleLabel(project, request.role)],
      ["요청자", request.requester], ["처리자", request.actor], ["대상과 범위", request.scope], ["다음 확인", request.next],
      ["등록·갱신", `${time(request.created)} · ${time(request.updated)}`], ["결과 근거", request.evidence],
      ...(request.document ? [["지침", <Link href={path("guidelines", project.id, { doc: request.document })}>{request.document}</Link>], ["기준 버전", request.base]] as [string, ReactNode][] : []),
    ]} />
    {request.proposed && <details><summary>수정안 원문</summary><pre className={`${styles.plain} ${styles.source}`}>{request.proposed}</pre></details>}
    <Entries entries={entries} />
    {request.source === "controller" ? <p>Controller에 등록된 요청입니다. 기존 하네스에서 관리자 답변과 처리 근거를 기록하면 여기에 표시됩니다.</p>
      : writable && ["open", "active"].includes(request.status) && <DevCommand key={request.revision} project={project.id} kind="request-move" label="처리 저장"
        fixed={{ id: request.id, revision: request.revision }}>
        <Field name="action" label="처리" options={[
          ...(request.status === "open" ? [{ value: "start", label: "처리 착수" }] : []),
          ...(request.type === "proposal" ? [] : [{ value: "verify", label: request.type === "approval" ? "승인" : "처리 완료" }]),
          { value: "reject", label: "반려" },
        ]} />
        <Field name="evidence" label="판정과 근거" />
      </DevCommand>}
    {request.type === "proposal" && request.source === "manual" &&
      <p>담당 세션은 기준 원문 확인 후 <code>scripts/dev-docs.ts</code>의 <code>complete</code> 명령으로 반영 커밋을 제출합니다.</p>}
  </Card>;
}

function Requests({ project, requests, query, tasks, asOf, writable }: {
  project: ProjectView; requests: WorkRequest[]; query: DevDocsQuery; tasks: Task[]; asOf: number; writable: boolean;
}) {
  const filtered = requests.filter(r => (!query.role || r.role === query.role) && (!query.state || r.status === query.state)
    && (!query.program || tasks.some(t => t.id === r.task && t.program === query.program))
    && (!["7", "30"].includes(query.days ?? "") || (r.updated && Date.parse(r.updated) >= asOf - Number(query.days) * 86400000))
    && (!query.q || `${r.id} ${r.task} ${r.title}`.toLowerCase().includes(query.q.toLowerCase())));
  return <Card className={styles.panel}>
    <h2>실행·승인·수정 요청</h2>
    <form className={styles.grid} action={`${devDocsPath}/requests`}>
      <input type="hidden" name="project" value={project.id} />
      <Field name="q" label="요청 ID 또는 제목" value={query.q} optional />
      <Field name="role" label="처리 역할" options={[{ value: "admin", label: "관리자" }, ...named(project.roles).filter(r => r.value !== "admin")]} value={query.role} optional />
      <Field name="program" label="프로그램" options={named(project.programs)} value={query.program} optional />
      <Field name="state" label="요청 상태" options={pairs(requestStates)} value={query.state} optional />
      <Field name="days" label="갱신 기간" value={query.days} options={pairs({ 7: "최근 7일", 30: "최근 30일" })} optional />
      <div className={styles.actions}><button>필터 적용</button></div>
    </form>
    {filtered.length ? <ul className={styles.list}>{filtered.map(r => <li key={r.id}>
      <Link href={path("requests", project.id, { request: r.id })} prefetch={false}>{r.title} · {r.id}</Link>
      <div className={styles.meta}>{requestLabels[r.type]} · {requestStates[r.status]} · {roleLabel(project, r.role)} · {time(r.updated)}</div>
      <Link href={path("overview", project.id, { task: r.task })}>{r.task}</Link>
    </li>)}</ul> : <p role="status">조건에 맞는 요청이 없습니다.</p>}
    {writable && <p>요청은 연결할 작업의 상세 화면에서 등록할 수 있습니다.</p>}
  </Card>;
}

function GuidelineText({ project, source, query }: { project: ProjectView; source: DocumentSource; query: DevDocsQuery }) {
  const lines = source.content.split("\n");
  const sections: { label: string; line: number }[] = [];
  let fence: string | undefined;
  if (source.content.length > 65536) lines.forEach((text, line) => {
    const boundary = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
    if (boundary && (!fence || (boundary[1][0] === fence[0] && boundary[1].length >= fence.length && !boundary[2].trim()))) {
      fence = fence ? undefined : boundary[1];
      return;
    }
    const heading = !fence && /^##\s+(.+)$/.exec(text);
    if (heading) sections.push({ label: heading[1], line });
  });
  const selectedIndex = sections.findIndex(({ label }) => label === query.section);
  const selected = selectedIndex < 0 ? 0 : selectedIndex;
  const whole = query.section === "all" || !sections.length;
  const content = whole ? source.content : lines.slice(selected === 0 ? 0 : sections[selected].line, sections[selected + 1]?.line).join("\n");
  const href = (section?: string) => path("guidelines", project.id, { ...query, section });
  return <>
    {sections.length > 0 && <details className={styles.documentSections}>
      <summary>문서 목차 · {whole ? "전체 원문" : sections[selected].label}</summary>
      <ul className={styles.list}>{sections.map(({ label, line }, index) => <li key={line}>
        <Link href={href(index === 0 ? undefined : label)} prefetch={false}
          aria-current={!whole && selected === index ? "location" : undefined}>{label}</Link>
      </li>)}</ul>
      <Link href={href("all")} prefetch={false} aria-current={whole ? "location" : undefined}>전체 원문 보기</Link>
    </details>}
    <pre className={`${styles.plain} ${styles.source}`}>{content}</pre>
  </>;
}

async function Guidelines({ access, query, requests }: { access: DevDocsAccess; query: DevDocsQuery; requests?: WorkRequest[] }) {
  const { project } = access;
  const groups = ["공통", "분야", "프로그램", "역할"];
  const normalized = query.q?.toLowerCase();
  const matches = project.documents.filter(doc => (!query.group || doc.group === query.group)
    && (!normalized || `${doc.label} ${doc.path} ${doc.scope ?? ""}`.toLowerCase().includes(normalized)));
  let source: DocumentSource | undefined;
  let unavailable = "";
  if (query.doc) {
    try { source = await readDocument(access, query.doc); }
    catch (error) { unavailable = error instanceof Error ? error.message : "지침 원본을 읽을 수 없습니다."; }
  }
  return <>
    <Card className={styles.panel}>
      <h2>지침 색인</h2>
      <form className={styles.grid} action={`${devDocsPath}/guidelines`}>
        <input type="hidden" name="project" value={project.id} />
        <Field name="q" label="지침 제목·경로 검색" value={query.q} optional />
        <Field name="group" label="범위" value={query.group} options={groups.map(value => ({ value, label: value }))} optional />
        <div className={styles.actions}><button>검색</button></div>
      </form>
      {groups.map(group => {
        const docs = matches.filter(doc => doc.group === group);
        return docs.length ? <section key={group}><h3>{group}</h3><ul className={styles.list}>{docs.map(doc =>
          <li key={doc.id}><Link href={path("guidelines", project.id, { doc: doc.id })} prefetch={false}>{doc.label}</Link>
            <span className={styles.meta}> · {doc.path}{!doc.role || !doc.scope ? " · 담당 또는 범위 보강 필요" : ""}</span></li>)}</ul></section> : null;
      })}
      {!matches.length && <p role="status">조건에 맞는 지침이 없습니다. 등록할 문서는 프로젝트의 지침 색인에 추가해 주세요.</p>}
    </Card>
    {unavailable && <Card className={styles.panel}><p role="alert">{unavailable}</p></Card>}
    {source && <Card className={styles.panel}>
      <h2>{source.entry.label}</h2>
      <Facts items={[["원문 경로", source.entry.path], ["원문 버전", source.version], ["마지막 갱신", time(source.updated)],
        ["담당", source.entry.role ? roleLabel(project, source.entry.role) : "보강 필요"], ["적용 범위", source.entry.scope ?? "보강 필요"]]} />
      <GuidelineText project={project} source={source} query={query} />
      <h3>지침 수정안과 반영 이력</h3>
      {requests ? <ul className={styles.list}>{requests.filter(item => item.document === source!.entry.id).map(item => <li key={item.id}>
        <Link href={path("requests", project.id, { request: item.id })}>{item.title}</Link> · {requestStates[item.status]} · {time(item.updated)}
        {item.evidence && <p className={styles.plain}>{item.evidence}</p>}
      </li>)}</ul> : <p>수정안 기록을 불러올 수 없습니다.</p>}
      {access.mode === "local" && <details><summary>문서 수정안 작성</summary><RequestForm project={project} document={source} /></details>}
    </Card>}
  </>;
}

function Overview({ project, tasks, requests, asOf }: { project: ProjectView; tasks: Task[]; requests: WorkRequest[]; asOf: number }) {
  const open = requests.filter(r => r.status === "open" || r.status === "active");
  const active = byTab(tasks, "active");
  const threshold = asOf - 7 * 86400000;
  const stale = active.filter(t => !t.updated || Date.parse(t.updated) < threshold);
  const cancelled = tasks.filter(task => task.state === "cancelled");
  return <>
    <Card className={styles.panel}><h2>작업과 요청 현황</h2>
      <div className={styles.row}>
        {tabs.slice(1, 5).map(([tab, name]) => <Link className={styles.count} key={tab} href={path(tab, project.id)}>{name} {byTab(tasks, tab).length}</Link>)}
        <Link className={styles.count} href={path("requests", project.id, { state: "open" })}>요청 대기 {open.filter(r => r.status === "open").length}</Link>
        <Link className={styles.count} href={path("requests", project.id, { state: "active" })}>요청 처리 중 {open.filter(r => r.status === "active").length}</Link>
      </div>
    </Card>
    <Card className={styles.panel}><h2>역할별 현재 작업</h2>
      {project.roles.length ? <ul className={styles.list}>{project.roles.map(role => {
        const rows = active.filter(task => task.role === role.id);
        return <li key={role.id}><Link href={path("active", project.id, { role: role.id })}>{role.label} {rows.length}건</Link>
          <p className={styles.meta}>{rows.length ? `${rows[0].title} · ${time(rows[0].updated)}` : "진행 중인 작업 없음"}
            {role.document && <> · <Link href={path("guidelines", project.id, { doc: role.document })}>역할 지침</Link></>}</p></li>;
      })}</ul> : <p>등록된 역할이 없습니다. 프로젝트 등록 파일에 역할을 추가해 주세요.</p>}
    </Card>
    <Card className={styles.panel}><h2>7일 이상 갱신되지 않은 작업</h2><TaskList project={project} tab="active" tasks={stale} filters={{}} /></Card>
    {cancelled.length > 0 && <Card className={styles.panel}><h2>취소된 작업</h2><TaskList project={project} tab="overview" tasks={cancelled} filters={{}} /></Card>}
  </>;
}

export async function AdminDevDocs({ email, projects, access, tab, query, sourceError }: {
  email: string; projects: ProjectView[]; access?: DevDocsAccess; tab: Tab; query: DevDocsQuery; sourceError: boolean;
}) {
  const project = access?.project;
  const writable = access?.mode === "local";
  let data: { tasks: Task[]; requests: WorkRequest[]; asOf: number } | undefined;
  let entries: History[] = [];
  let selectedTask: Task | undefined;
  let selectedRequest: WorkRequest | undefined;
  if (access) {
    try {
      data = await readWork(access);
      selectedTask = query.task ? data.tasks.find(t => t.id === query.task) : undefined;
      selectedRequest = tab === "requests" && query.request ? data.requests.find(r => r.id === query.request) : undefined;
      const item = selectedRequest?.id ?? selectedTask?.id;
      if (item) entries = await readHistory(access, item);
    } catch { sourceError = true; }
  }
  const title = tabs.find(([value]) => value === tab)?.[1];
  return <SessionBoundary account={email}><div className={admin.console}><div className={admin.workspace} data-admin-workspace>
    <AdminHeader email={email} page="dev-docs" />
    <main id="main-content" className="content"><ProtectedContent><div className={styles.page}>
      <h1>개발 문서 관리</h1>
      {projects.length > 1 && <form className={styles.row} action={`${devDocsPath}/${tab}`}>
        <Field name="project" label="프로젝트" value={project?.id} options={projects.map(p => ({ value: p.id, label: p.name }))} />
        <div className={styles.actions}><button>프로젝트 열기</button></div>
      </form>}
      <div className={styles.stack}>
        <nav aria-label="개발 문서 관리" className={styles.tabs}>
          {tabs.map(([value, name]) => <Link key={value} href={project ? path(value, project.id) : `${devDocsPath}/${value}`}
            aria-current={value === tab ? "page" : undefined} prefetch={false}>{name}</Link>)}
        </nav>
        <section className={styles.stack} aria-label={title}>
          {!project && <Card className={styles.panel}>{sourceError
            ? <p role="alert">프로젝트 등록 원본을 불러올 수 없습니다. Controller 발행 상태와 운영 저장소 연결을 확인해 주세요.</p>
            : <><h2>등록된 프로젝트가 없습니다</h2><p>운영 호스트에서 <code>docs/dev-management/project.example.json</code>을 참고해 Controller 폴더의 <code>dev-docs-projects.json</code>에 프로젝트와 관리자 계정 ID를 등록해 주세요.</p></>}</Card>}
          {access && project && <><h2>{title} · {project.name}</h2>
            {sourceError && <Card className={styles.panel}><p role="alert">작업 상태 원본을 가져오지 못했습니다. Controller와 저장 경로를 확인해 주세요.</p></Card>}
            {access.mode === "published" && <p className={styles.meta}>Controller 발행 {time(access.refreshedAt)} · 변경은 연결된 관리 화면에서 처리합니다.</p>}
            {tab === "guidelines" && <Guidelines access={access} query={query} requests={data?.requests} />}
            {data && <>
              {selectedTask && <TaskDetail project={project} task={selectedTask} requests={data.requests.filter(r => r.task === selectedTask.id)} entries={entries} writable={writable} />}
              {query.task && !selectedTask && <p role="alert">이 프로젝트에서 작업을 찾을 수 없습니다.</p>}
              {selectedRequest && <RequestDetail project={project} request={selectedRequest} entries={entries} writable={writable} />}
              {query.request && !selectedRequest && tab === "requests" && <p role="alert">이 프로젝트에서 요청을 찾을 수 없습니다.</p>}
              {tab === "overview" && <Overview project={project} {...data} />}
              {tab === "requests" && <Requests project={project} {...data} query={query} writable={writable} />}
              {["active", "completed", "approval", "planned"].includes(tab) && <Card className={styles.panel}>
                <TaskFilters project={project} tab={tab} query={query} />
                <TaskList project={project} tab={tab} tasks={applyFilters(byTab(data.tasks, tab), query, data.asOf)} filters={{
                  role: query.role || "", program: query.program || "", state: query.state || "", days: query.days || "", q: query.q || "",
                }} />
                {tab === "planned" && writable && <NewTask project={project} />}
              </Card>}
            </>}
          </>}
        </section>
      </div>
    </div></ProtectedContent></main>
  </div></div></SessionBoundary>;
}
