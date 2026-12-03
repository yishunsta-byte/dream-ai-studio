/* global Buffer, console, fetch, process, URL, AbortSignal */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { userInfo } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const published = process.argv.includes("--published");
const root = join(repo, "tmp", "dev-docs-http-" + randomUUID());
const docs = join(root, "source");
await mkdir(docs, { recursive: true });
const note = "# 기본 지침\n\n[악성 링크](javascript:window.devDocsInjected=true)\n<script>window.devDocsInjected=true</script>\n";
const revised = "# 반영한 지침\n\n검수 범위를 정리합니다.\n";
await writeFile(join(docs, "RULES.md"), note);
await writeFile(join(docs, "OTHER.md"), "# 다른 프로젝트의 비공개 지침\n");
const git = (...args) => execFileSync("git", args, { cwd: docs, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
git("init", "--quiet");
git("config", "user.email", "fixture@example.invalid");
git("config", "user.name", "Fixture");
git("config", "core.autocrlf", "false");
git("add", ".");
git("commit", "--quiet", "-m", "fixture");

const owner = { id: randomUUID(), email: "admin@example.invalid", role: "authenticated", aud: "authenticated" };
const outsider = { ...owner, id: randomUUID(), email: "other@example.invalid" };
const ordinary = { ...owner, id: randomUUID(), email: "normal@example.invalid" };
const unregistered = { ...owner, id: randomUUID(), email: "unregistered@example.invalid" };
const users = new Map();
function authCookie(user) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = "header." + Buffer.from(JSON.stringify({ sub: user.id, exp })).toString("base64url") + "." + randomUUID();
  users.set("Bearer " + token, user);
  return "sb-127-auth-token=base64-" + Buffer.from(JSON.stringify({
    access_token: token, refresh_token: "fixture", token_type: "bearer", expires_at: exp, user,
  })).toString("base64url");
}
const cookies = { owner: authCookie(owner), outsider: authCookie(outsider), ordinary: authCookie(ordinary), unregistered: authCookie(unregistered) };
const auth = createServer((request, response) => {
  const user = users.get(request.headers.authorization);
  const url = new URL(request.url, "http://fixture.invalid");
  const reply = (status, body) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  if (url.pathname === "/auth/v1/user") return reply(user ? 200 : 401, user ?? { message: "unauthorized" });
  if (published && url.pathname === "/rest/v1/dream_dev_docs_snapshots") {
    assert.equal(request.method, "GET");
    if (!user) return reply(401, { message: "unauthorized" });
    if (user.id !== owner.id) return reply(200, []);
    const key = url.searchParams.get("item_key")?.slice(3);
    if (key === "project") {
      return reply(200, [{ project_id: "dream", payload: { project, refreshedAt: new Date().toISOString() } }]);
    }
    if (url.searchParams.get("project_id") !== "eq.dream") return reply(200, []);
    const payload = publishedRows[key];
    return reply(200, payload ? [{ payload }] : []);
  }
  return reply(404, { message: "fixture endpoint unavailable" });
});
await new Promise(resolve => auth.listen(0, "127.0.0.1", resolve));

const project = { id: "dream", name: "Dream 문서 검수", admins: [owner.id], root: docs, controller: true,
  roles: [{ id: "master", label: "Codex(Master)", principal: userInfo().username, admin: true },
    { id: "front", label: "Claude-front", principal: userInfo().username }],
  programs: [{ id: "image", label: "이미지 스타일 분석", prefix: ["LEGACY"] }],
  documents: [{ id: "guide", label: "역할 운영 지침", path: "RULES.md", group: "역할", role: "front", scope: "검수" },
    { id: "missing", label: "미연결 원본", path: "MISSING.md", group: "공통" },
    { id: "unsafe", label: "허용 범위 밖", path: "../OTHER.md", group: "공통" }] };
const publishedTask = { id: "LEGACY-01", title: "Controller 기존 착수", role: "front", source: "controller",
  program: "image", dependencies: [], state: "active", priority: "P2", revision: 0 };
const publishedRequest = { id: "HUMAN-EXISTING", task: publishedTask.id, title: "기존 관리자 요청", role: "admin", type: "execution",
  source: "controller", status: "open", revision: 0 };
const progress = { summary: "8dcbb4d5 배포 완료, 남은 범위: 실분석 1회 승인", at: "2026-12-02T09:00:00.000Z", resolution: "REPORTED" };
const publishedProgress = { ...publishedRequest, id: "HUMAN-PROGRESS", title: "진행 요청 등록 제목", status: "active", latest: progress };
const publishedRows = {
  work: { tasks: [publishedTask], requests: [publishedRequest, publishedProgress] },
  history: { [publishedRequest.id]: [{ item: publishedRequest.id, actor: "Controller", action: "HUMAN_REQUEST",
    at: new Date().toISOString(), detail: "실행 범위 확인" }] },
  "doc:guide": { entry: project.documents[0], content: note, version: createHash("sha256").update(note).digest("hex"),
    updated: new Date().toISOString() },
};
await writeFile(join(root, "dev-docs-projects.json"), JSON.stringify([project,
  { ...project, id: "other", name: "별개 프로젝트", admins: [outsider.id], controller: false,
    documents: [{ ...project.documents[0], path: "OTHER.md" }] }]));
const database = new DatabaseSync(join(root, "controller.sqlite"));
database.exec(`CREATE TABLE tasks(task TEXT PRIMARY KEY, state TEXT, card TEXT, receipt TEXT, priority INTEGER);
  CREATE TABLE requests(request TEXT PRIMARY KEY,status TEXT,card TEXT);
  CREATE TABLE events(sequence INTEGER PRIMARY KEY, id TEXT, timestamp TEXT,kind TEXT,task TEXT,summary TEXT,data TEXT);`);
database.prepare("INSERT INTO tasks VALUES (?,?,?,?,?)").run("LEGACY-01", "RUNNING", JSON.stringify({
  role: "Claude-front", summary: "Controller 기존 착수", allowedPaths: ["docs/RULES.md"], acceptance: ["시험"], recipient: "fixture-session",
}), null, 2);
database.prepare("INSERT INTO requests VALUES (?,?,?)").run("HUMAN-EXISTING", "OPEN", JSON.stringify({
  task: "LEGACY-01", category: "MANUAL_ACTION", summary: "기존 관리자 요청", scope: "시험", resume: "검수 결과 확인",
}));
database.prepare("INSERT INTO requests VALUES (?,?,?)").run("HUMAN-PROGRESS", "REPORTED", JSON.stringify({
  task: "LEGACY-01", category: "AUTHORIZATION", summary: "진행 요청 등록 제목", scope: "시험", resume: "승인 수신",
}));
for (const [sequence, kind, timestamp, summary, data] of [
  [1, "HUMAN_REQUEST", "2026-12-01T17:36:46.104Z", "진행 요청 등록 제목", { request: "HUMAN-PROGRESS" }],
  [2, "HUMAN_ANSWER", progress.at, progress.summary, { request: "HUMAN-PROGRESS", command: "CMD-1", evidence: "msg_fixture", resolution: "REPORTED" }],
]) database.prepare("INSERT INTO events VALUES (?,?,?,?,?,?,?)").run(sequence, "e" + sequence, timestamp, kind, null, summary, JSON.stringify(data));
database.close();

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(path|systemroot|windir|temp|tmp|pathext|comspec|systemdrive|localappdata|userprofile|username)$/i.test(key))),
  NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1", DREAM_AUTH_MODE: "supabase",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:" + auth.address().port, NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-public",
  DREAM_ALLOWED_EMAILS: [owner, outsider, unregistered].map(user => user.email).join(","),
  ...(published ? { VERCEL: "1" } : { DREAM_HARNESS_CONTROL_ROOT: root }), DREAM_DATA_ROOT: root,
};
const program = 'const next=require("next")({dev:true,webpack:true,hostname:"127.0.0.1"});next.prepare().then(()=>{const server=require("node:http").createServer(next.getRequestHandler());server.listen(0,"127.0.0.1",()=>{const port=server.address().port;if(process.env.VERCEL)process.env.DREAM_SITE_URL="http://127.0.0.1:"+port;console.log("DEV DOCS READY "+port);});});';
const startup = join(root, "start.cjs");
await writeFile(startup, program);
const child = spawn(process.execPath, [startup], { cwd: repo, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
child.stdout.on("data", data => { log = (log + data).slice(-16000); });
child.stderr.on("data", data => { log = (log + data).slice(-16000); });
const done = new Promise(resolve => child.once("exit", resolve));
const base = "/admin/dev-docs";
const api = "/api/admin/dev-docs/dream";
const sha = (text) => createHash("sha256").update(text).digest("hex");
const item = (operation) => ({ operation, event: randomUUID() });
let origin;

async function call(path, cookie, status, init = {}) {
  const response = await fetch(origin + path, {
    ...init, redirect: "manual", signal: AbortSignal.timeout(90000), headers: { ...init.headers, ...(cookie ? { cookie } : {}) },
  });
  const text = await response.text();
  assert.equal(response.status, status, path + " " + text.slice(0, 850));
  return { text, response, json: () => JSON.parse(text) };
}
const get = (path, status = 200) => call(path, cookies.owner, status);
const send = async (body, status = 200) => (await call(api, cookies.owner, status, {
  method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
})).json();
const move = (id, revision, state) => item({ kind: "task-move", id, revision, state, note: "진행 정보", evidence: "fixture-test.log" });
const request = (type, extra = {}) => item({ kind: "request-create", task: "DOCS-1", type, role: "admin", title: "검수 요청",
  scope: "테스트 환경", next: "결과 로그 확인", ...extra });
const requestMove = (id, revision, action, evidence = "검수 결과") => item({ kind: "request-move", id, revision, action, evidence });
const command = (method, filename, role = "front") => JSON.parse(execFileSync(process.execPath,
  ["--import", "tsx", "scripts/dev-docs.ts", method, "dream", role, filename], { cwd: repo, env, encoding: "utf8", windowsHide: true }));
const file = async (body) => {
  const path = join(root, body.event + ".json");
  await writeFile(path, JSON.stringify(body));
  return path;
};

try {
  for (let i = 0; i < 260 && !/DEV DOCS READY (\d+)/.test(log) && child.exitCode === null; i++) await delay(100);
  const port = log.match(/DEV DOCS READY (\d+)/)?.[1];
  assert.ok(port, log);
  origin = "http://127.0.0.1:" + port;
  assert.match((await get("/admin")).text, /개발 문서 관리/);
  for (const [tab, label] of [["overview", "한눈에 보기"], ["active", "개발 진행 중"], ["completed", "개발완료"],
    ["approval", "개발승인 대기중"], ["planned", "개발 예정"], ["requests", "관리자 실행요청"], ["guidelines", "지침 관리"]]) {
    const page = await get(base + "/" + tab + "?project=dream");
    assert.ok(page.text.includes(label));
    const header = page.text.indexOf('href="/admin#admin-image-analysis"');
    const tabs = page.text.indexOf('aria-label="개발 문서 관리"');
    const content = page.text.indexOf(`aria-label="${label}"`);
    assert.ok(header > 0 && header < tabs && tabs < content, `Admin header, tab row and content order for ${tab}`);
    assert.ok(page.text.includes(`aria-current="page" href="/admin/dev-docs/${tab}?project=dream"`), `Active tab for ${tab}`);
  }
  for (const [cookie, status] of [[undefined, 401], [cookies.ordinary, 403], [cookies.outsider, 404]]) {
    for (const path of [api, api + "/document/guide", api + "/request/HUMAN-EXISTING", api + "/task/LEGACY-01"]) {
      assert.match((await call(path, cookie, status)).response.headers.get("cache-control"), /no-store/);
    }
  }
  await call(base + "/guidelines?project=dream&doc=guide", undefined, 307);
  await call(base + "/guidelines?project=dream&doc=guide", cookies.ordinary, 307);
  assert.ok((await call(base, cookies.unregistered, 200)).text.includes("등록된 프로젝트가 없습니다"));
  const forbiddenPage = await call(base + "/guidelines?project=dream&doc=guide", cookies.outsider, 404);
  assert.ok(!forbiddenPage.text.includes("기본 지침"));
  await call(api.replace("/dream", "/other") + "/document/guide", cookies.owner, 404);
  // 최근 처리: 마지막 관리자 답변을 상세 첫 항목으로, 등록 당시 제목과 ID는 그대로. 답변 없는 요청과 이전 발행본은 항목 없이 표시.
  const progressPage = (await get(base + "/requests?project=dream&request=HUMAN-PROGRESS")).text;
  const latestAt = progressPage.indexOf("<dt>최근 처리</dt>");
  assert.ok(latestAt > 0 && latestAt < progressPage.indexOf("<dt>요청 ID</dt>"), "최근 처리가 상세 첫 항목");
  assert.ok(progressPage.includes(progress.summary) && progressPage.includes("중간 보고") && progressPage.includes("진행 요청 등록 제목"));
  assert.deepEqual((await get(api + "/request/HUMAN-PROGRESS")).json().item.latest, progress);
  assert.ok(!(await get(base + "/requests?project=dream&request=HUMAN-EXISTING")).text.includes("<dt>최근 처리</dt>"));
  assert.equal((await get(api + "/request/HUMAN-EXISTING")).json().item.latest, undefined);
  if (published) {
    assert.match((await get(base + "/overview")).text, /Controller 발행/);
    assert.match((await get(base + "/active")).text, /Controller 기존 착수/);
    assert.match((await get(base + "/requests?request=HUMAN-EXISTING")).text, /실행 범위 확인/);
    assert.equal((await get(api + "/document/guide")).json().content, note);
    assert.equal((await get(api + "/request/HUMAN-EXISTING")).json().item.task, "LEGACY-01");
    assert.equal((await get(api + "/request/HUMAN-EXISTING")).json().history.length, 1);
    await get(api + "/document/missing", 503);
    await send({}, 503);
    console.log("PASS: published project, seven tabs, linked requests and history, document reads, cross-account protection, write refusal");
  } else {
  await call(api, cookies.owner, 403, {
    method: "POST", headers: { origin: "http://different.invalid", "content-type": "application/json" }, body: "{}",
  });
  assert.equal((await get(api)).json().tasks[0].id, "LEGACY-01");
  assert.equal((await get(api + "/request/HUMAN-EXISTING")).json().item.task, "LEGACY-01");

  await send(item({ kind: "task-create", id: "DOCS-1", title: "관리자 문서 검수", program: "image", role: "front", priority: "P2",
    scope: "docs", acceptance: "승인 후 독립 검수", next: "승인을 요청합니다." }));
  const approval = await send(request("approval"));
  assert.equal((await get(api + "/task/DOCS-1")).json().item.state, "approval");
  assert.ok((await get(base + "/overview?project=dream")).text.includes("개발승인 대기중<!-- --> <!-- -->1"), "Approval count");
  await send(move("DOCS-1", 2, "active"), 409);
  const packet = requestMove(approval.id, 1, "verify");
  const race = await Promise.all([send(packet), send(packet)]);
  assert.deepEqual(race[0], race[1]);
  await send(requestMove(approval.id, 1, "reject"), 409);
  assert.equal((await get(api + "/request/" + approval.id)).json().history.length, 2);
  await send(item({ kind: "task-assign", id: "DOCS-1", revision: 3, action: "assign", session: "fixture-front", evidence: "범위 확정" }));
  await send(move("DOCS-1", 4, "active"), 409);
  await send(item({ kind: "task-assign", id: "DOCS-1", revision: 4, action: "deliver", evidence: "전달 영수증" }));
  command("submit", await file(item({ kind: "task-assign", id: "DOCS-1", revision: 5, action: "accept", evidence: "수락 기록" })));
  await send(move("DOCS-1", 6, "active"));
  await send(move("DOCS-1", 7, "review"));
  await send(move("DOCS-1", 8, "done"));
  const completed = (await get(api + "/task/DOCS-1")).json().item;
  assert.equal(completed.state, "done");
  assert.equal(completed.deployment, undefined);
  await send(item({ kind: "deployment", id: "DOCS-1", revision: 9, deployment: "pending", version: "v1", evidence: "미배포 검수본" }));
  const completionPage = await get(base + "/completed?project=dream&task=DOCS-1");
  assert.match(completionPage.text, /미배포/);

  const execution = await send(request("execution"));
  const simultaneous = await Promise.all([1, 2].map(() => fetch(origin + api, {
    method: "POST", headers: { cookie: cookies.owner, origin, "content-type": "application/json" },
    body: JSON.stringify(requestMove(execution.id, 1, "verify")),
  })));
  assert.deepEqual(simultaneous.map(response => response.status).sort(), [200, 409]);
  await Promise.all(simultaneous.map(response => response.arrayBuffer()));
  assert.equal((await get(api + "/request/" + execution.id)).json().history.length, 2);
  const memo = await send(request("memo", { role: "front", title: "역할 전달 사항" }));
  assert.equal(command("show", memo.id).item.type, "memo");
  command("complete", await file(requestMove(memo.id, 1, "verify")));
  assert.equal((await get(api + "/request/" + memo.id)).json().item.status, "verified");

  const proposal = await send(request("proposal", { title: "운영 지침 수정", role: "front", document: "guide", base: sha(note), proposed: revised }));
  command("submit", await file(requestMove(proposal.id, 1, "start")));
  await writeFile(join(docs, "RULES.md"), revised);
  git("add", "RULES.md");
  git("commit", "--quiet", "-m", "Apply proposal");
  const commit = git("rev-parse", "HEAD");
  assert.equal(command("complete", await file(requestMove(proposal.id, 2, "verify", commit))).status, "verified");
  const change = (await get(api + "/request/" + proposal.id)).json().item;
  assert.equal(change.evidence, commit);
  const conflict = await send(request("proposal", { role: "front", document: "guide", base: sha(note), proposed: "다른 버전" }));
  assert.equal(conflict.status, "conflict");
  assert.equal(await readFile(join(docs, "RULES.md"), "utf8"), revised);
  const incoming = await send(request("proposal", { role: "front", document: "guide", base: sha(revised), proposed: "다음 검수 버전" }));
  await writeFile(join(docs, "RULES.md"), "새 세션의 변경");
  assert.equal(command("submit", await file(requestMove(incoming.id, 1, "start"))).status, "conflict");
  assert.equal(await readFile(join(docs, "RULES.md"), "utf8"), "새 세션의 변경");

  await writeFile(join(docs, "RULES.md"), note);
  const rendered = (await get(base + "/guidelines?project=dream&doc=guide")).text;
  assert.ok(rendered.includes("&lt;script&gt;window.devDocsInjected=true&lt;/script&gt;"));
  assert.ok(!rendered.includes('href="javascript:') && !rendered.includes("<script>window.devDocsInjected=true</script>"));
  await get(api + "/document/missing", 503);
  await get(api + "/document/unsafe", 503);
  const missing = (await get(base + "/guidelines?project=dream&doc=missing")).text;
  assert.ok(missing.includes("지침 원본을 읽을 수 없습니다."));
  const empty = (await get(base + "/completed?project=dream&q=not-found")).text;
  assert.ok(empty.includes("조건에 맞는 작업이 없습니다."));
  console.log("PASS: 7 direct tab routes, top menu and content order, authentication, project boundaries, request + task lifecycle, concurrent writes, CLI proof, conflicts, document rendering");
  }
  if (process.argv.includes("--browser")) {
    const descriptor = join(root, "browser.json");
    await writeFile(descriptor, JSON.stringify({ origin, cookie: cookies.owner }));
    console.log("BROWSER " + descriptor);
    for (let i = 0; i < 75; i++) {
      await delay(1000);
      try { await readFile(join(root, "browser.done")); break; } catch { /* wait for local browser proof */ }
    }
  }
} catch (error) {
  console.error(log);
  throw error;
} finally {
  child.kill();
  await done;
  auth.closeAllConnections();
  auth.close();
}
