import { execFileSync } from "node:child_process";
import { userInfo } from "node:os";
import { readFileSync } from "node:fs";
import { packet, type WorkRequest } from "../lib/dev-docs/model";
import { loadProjects, markdownVersion, type Project } from "../lib/dev-docs/projects";
import { withDevDocs } from "../lib/dev-docs/store";

const git = (project: Project, args: string[]) => execFileSync("git", args, {
  cwd: project.root, encoding: "utf8", maxBuffer: 6 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
});
function documentCommit(project: Project, request: WorkRequest, commit: string) {
  if (!/^[a-f0-9]{40}$/.test(commit)) return false;
  const path = project.documents.find(doc => doc.id === request.document)?.path;
  if (!path || !request.base || !request.proposed) return false;
  try {
    const [head, parent] = git(project, ["rev-list", "--parents", "-n", "1", commit]).trim().split(/\s+/);
    if (head !== commit || !parent) return false;
    git(project, ["merge-base", "--is-ancestor", commit, "HEAD"]);
    const before = git(project, ["show", `${parent}:${path}`]);
    const after = git(project, ["show", `${commit}:${path}`]);
    return markdownVersion(before) === request.base && markdownVersion(after) === markdownVersion(request.proposed);
  } catch { return false; }
}

function main() {
  const [command, projectId, roleId, input] = process.argv.slice(2);
  if (!command || !projectId || !roleId || !["list", "show", "submit", "complete"].includes(command)) {
    throw Error("사용법: node --import tsx scripts/dev-docs.ts <list|show|submit|complete> <프로젝트 ID> <역할 ID> [요청 ID 또는 JSON 파일]");
  }
  const project = loadProjects().find(item => item.id === projectId);
  if (!project) throw Error("등록된 프로젝트를 찾을 수 없습니다.");
  const role = project.roles.find(item => item.id === roleId);
  const user = userInfo().username;
  if (!role?.principal || role.principal.toLowerCase() !== user.toLowerCase()) throw Error("이 OS 계정에 매핑된 역할을 확인해 주세요.");
  const actor = { id: `${user}/${role.id}`, role: role.id, admin: role.admin ?? false };
  withDevDocs(project, store => {
    if (command === "list" || command === "show") {
      const { requests, tasks } = store.snapshot();
      const visible = requests.filter(request => actor.admin || (request.role === role.id && tasks.some(task => task.id === request.task)));
      if (command === "list") {
        console.log(JSON.stringify(visible.map(({ proposed, ...request }) => { void proposed; return request; }), null, 2));
        return;
      }
      const item = visible.find(request => request.id === input);
      if (!item) throw Error("지정한 역할에서 요청을 찾을 수 없습니다.");
      console.log(JSON.stringify({ item, history: store.history(item.id) }, null, 2));
      return;
    }
    if (!input) throw Error("요청 패킷 JSON 파일이 필요합니다.");
    const parsed = packet.parse(JSON.parse(readFileSync(input, "utf8").replace(/^\uFEFF/, "")));
    if (command === "complete" && (parsed.operation.kind !== "request-move" || parsed.operation.action !== "verify")) {
      throw Error("complete에는 요청 완료 패킷을 입력하세요.");
    }
    const proof = command === "complete" ? { documentCommit: (request: WorkRequest, commit: string) => documentCommit(project, request, commit) } : {};
    console.log(JSON.stringify(store.submit(parsed, actor, proof), null, 2));
  });
}

try { main(); }
catch (error) {
  console.error(error instanceof Error ? error.message : "요청을 처리할 수 없습니다.");
  process.exitCode = 1;
}
