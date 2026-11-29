import { authDeniedResponse } from "@/lib/auth/api";
import { resolveServerAuth } from "@/lib/auth/resolve";
import { DevDocsError, packet } from "@/lib/dev-docs/model";
import { webActor } from "@/lib/dev-docs/projects";
import { readDocument, readHistory, readProjects, readWork } from "@/lib/dev-docs/read";
import { withDevDocs } from "@/lib/dev-docs/store";
import { readLimitedText, rejectForeignWrite } from "@/lib/public-showcase/admin-publication-http";

const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
const reply = (data: unknown, status = 200) => Response.json(data, { status, headers });
const failure = (error: unknown) => error instanceof DevDocsError
  ? reply({ error: error.message }, error.status) : reply({ error: "개발 문서 관리 원본을 불러올 수 없습니다." }, 503);
type Context = { project: string; resource: string[] };

export function devDocsContext(request: Request): Context | null {
  const { pathname, searchParams: query } = new URL(request.url);
  const prefix = "/api/admin/dev-docs/";
  if (pathname.startsWith(prefix)) {
    const [project = "", ...resource] = pathname.slice(prefix.length).split("/").map(value => {
      try { return decodeURIComponent(value); } catch { return ""; }
    });
    return { project, resource };
  }
  const project = query.get("devDocsProject");
  if (!project) return null;
  const kind = query.get("devDocsResource");
  const item = query.get("devDocsId");
  return { project, resource: kind === null && item === null ? [] : [kind ?? "", item ?? ""] };
}

async function authorize(context: Context) {
  const auth = await resolveServerAuth();
  if (auth.kind === "denied") return authDeniedResponse(auth);
  if (auth.kind !== "verified") return reply({ error: "관리자 로그인이 필요합니다." }, 401);
  const { project: key, resource } = context;
  const source = (await readProjects(auth.userId)).find(item => item.project.id === key);
  if (!source) return reply({ error: "프로젝트를 찾을 수 없습니다." }, 404);
  return { source, resource, actor: webActor(auth.userId, auth.email) };
}

export async function getDevDocs(context: Context) {
  try {
    const access = await authorize(context);
    if (access instanceof Response) return access;
    const { source, resource } = access;
    const [kind, id] = resource;
    if (kind === "document" && id && resource.length === 2) return reply(await readDocument(source, id));
    if (resource.length === 0 || (resource.length === 2 && id && (kind === "task" || kind === "request"))) {
      const data = await readWork(source);
      if (!resource.length) return reply({ ...data, requests: data.requests.map(({ proposed, ...summary }) => { void proposed; return summary; }) });
      const item = (kind === "task" ? data.tasks : data.requests).find(row => row.id === id);
      return item ? reply({ item, history: await readHistory(source, item.id) }) : reply({ error: "항목을 찾을 수 없습니다." }, 404);
    }
    return reply({ error: "경로를 찾을 수 없습니다." }, 404);
  } catch (error) { return failure(error); }
}

export async function postDevDocs(request: Request, context: Context) {
  try {
    const access = await authorize(context);
    if (access instanceof Response) return access;
    if (access.resource.length) return reply({ error: "경로를 찾을 수 없습니다." }, 404);
    const refused = rejectForeignWrite(request, process.env);
    if (refused) return refused;
    if (access.source.mode === "published") return reply({ error: "운영 화면은 원본을 조회합니다. 변경은 Controller에 연결된 관리 화면에서 처리해 주세요." }, 503);
    const body = await readLimitedText(request, 450_000);
    if (body === "too-large") return reply({ error: "요청이 너무 큽니다." }, 413);
    if (body === "invalid") return reply({ error: "요청 형식을 확인해 주세요." }, 400);
    let raw;
    try { raw = JSON.parse(body); } catch { return reply({ error: "요청 형식을 확인해 주세요." }, 400); }
    const parsed = packet.safeParse(raw);
    if (!parsed.success) return reply({ error: "필수 항목과 입력 형식을 확인해 주세요." }, 400);
    return reply(withDevDocs(access.source.project, store => store.submit(parsed.data, access.actor)));
  } catch (error) { return failure(error); }
}
