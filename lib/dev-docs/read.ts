import "server-only";
import { createSupabaseServer } from "@/lib/auth/server";
import { DevDocsError } from "./model";
import { accessibleProjects, documentSource, type Project, type ProjectView } from "./projects";
import { devDocsSnapshots, type PublishedDocument, type PublishedHistory, type PublishedProject, type WorkSnapshot } from "./published-schema";
import { withDevDocs } from "./store";

export type DevDocsAccess = { project: Project; mode: "local" } | { project: ProjectView; mode: "published"; refreshedAt: string };
const publishedMode = () => Boolean(process.env.VERCEL && !process.env.DREAM_HARNESS_CONTROL_ROOT);
const unavailable = () => new DevDocsError(503, "개발 문서 관리 원본을 불러올 수 없습니다.");

async function publishedRows() {
  const client = await createSupabaseServer({ fetch: (input, init) => fetch(input, {
    ...init, cache: "no-store", signal: init?.signal ?? AbortSignal.timeout(8000),
  }) });
  if (!client) throw unavailable();
  return client.from(devDocsSnapshots);
}

export async function readProjects(userId: string): Promise<DevDocsAccess[]> {
  if (!publishedMode()) return accessibleProjects(userId).map(project => ({ project, mode: "local" }));
  const table = await publishedRows();
  const result = await table.select("project_id,payload").eq("viewer_id", userId).eq("item_key", "project").order("project_id");
  if (result.error) throw unavailable();
  return result.data.map(({ payload }) => {
    const { project, refreshedAt } = payload as PublishedProject;
    return { project, refreshedAt, mode: "published" };
  });
}

async function readPublished<T>(project: string, key: string): Promise<T | null> {
  const table = await publishedRows();
  const result = await table.select("payload").eq("project_id", project).eq("item_key", key).maybeSingle();
  if (result.error) throw unavailable();
  return result.data ? result.data.payload as T : null;
}

export async function readWork(access: DevDocsAccess) {
  if (access.mode === "local") return withDevDocs(access.project, store => store.snapshot());
  const data = await readPublished<WorkSnapshot>(access.project.id, "work");
  if (!data) throw unavailable();
  return { ...data, asOf: Date.now() };
}

export async function readHistory(access: DevDocsAccess, item: string) {
  if (access.mode === "local") return withDevDocs(access.project, store => store.history(item));
  const history = await readPublished<PublishedHistory>(access.project.id, "history");
  return history && Object.hasOwn(history, item) ? history[item] : [];
}

export async function readDocument(access: DevDocsAccess, id: string) {
  if (access.mode === "local") return documentSource(access.project, id);
  if (!access.project.documents.some(entry => entry.id === id)) throw new DevDocsError(404, "등록된 지침을 찾을 수 없습니다.");
  const source = await readPublished<PublishedDocument>(access.project.id, `doc:${id}`);
  if (!source || "unavailable" in source) throw new DevDocsError(503, "지침 원본을 읽을 수 없습니다. 원본 발행 상태를 확인해 주세요.");
  return source;
}
