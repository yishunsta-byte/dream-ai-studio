import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { cleanMarkdown, DevDocsError, id, type Actor } from "./model";

const role = z.object({ id, label: z.string().min(1), aliases: z.array(z.string().min(1)).optional(), session: z.string().optional(), document: id.optional(),
  principal: z.string().min(1).optional(), admin: z.boolean().optional() });
const document = z.object({ id, label: z.string().min(1), path: z.string().min(1), group: z.enum(["공통", "분야", "프로그램", "역할"]),
  role: id.optional(), scope: z.string().optional() });
const project = z.object({ id, name: z.string().min(1), admins: z.array(z.uuid()).min(1), root: z.string().min(1),
  controller: z.boolean().default(false), roles: z.array(role), programs: z.array(z.object({ id, label: z.string(), prefix: z.array(z.string()).default([]) })),
  documents: z.array(document) });
export type Project = z.infer<typeof project>;
export type ProjectView = Pick<Project, "id" | "name" | "roles" | "programs" | "documents">;
export type DocumentEntry = z.infer<typeof document>;
export type DocumentSource = ReturnType<typeof documentSource>;
export function controlDirectory() {
  const configured = process.env.DREAM_HARNESS_CONTROL_ROOT;
  return configured ? resolve(configured) : join(process.cwd(), "tmp", "master-harness");
}

export function loadProjects(directory = controlDirectory()): Project[] {
  let raw;
  // The Controller registry and mounted documentation live on the runtime host.
  const registry = join(directory, "dev-docs-projects.json");
  try { raw = readFileSync(/* turbopackIgnore: true */ registry, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  const projects = z.array(project).parse(JSON.parse(raw.replace(/^\uFEFF/, "")));
  if (new Set(projects.map(p => p.id)).size !== projects.length || projects.filter(p => p.controller).length > 1) throw Error("Duplicate project or Controller binding");
  for (const p of projects) {
    if (!isAbsolute(p.root)) throw Error("Expected absolute repository root");
    for (const group of [p.roles, p.programs, p.documents]) {
      if (new Set(group.map(item => item.id)).size !== group.length) throw Error("Duplicate project registry entry");
    }
  }
  return projects;
}

export function accessibleProjects(userId: string, directory?: string) {
  return loadProjects(directory).filter(p => p.admins.some(value => value.toLowerCase() === userId.toLowerCase()));
}

export function webActor(userId: string, email: string): Actor {
  return { id: email || userId, role: "admin", admin: true };
}

export function markdownVersion(content: string) {
  return createHash("sha256").update(cleanMarkdown(content)).digest("hex");
}

export function documentSource(project: Project, docId: string) {
  const entry = project.documents.find(item => item.id === docId);
  if (!entry) throw new DevDocsError(404, "등록된 지침을 찾을 수 없습니다.");
  const path = entry.path;
  if (!/^(?:[\w-]+\/)*[\w.-]+\.md$/i.test(path) || path.split("/").some(part => part === "..")) {
    throw new DevDocsError(503, "지침 원본 경로를 확인해 주세요.");
  }
  try {
    const configuredRoot = project.root;
    const root = realpathSync(/* turbopackIgnore: true */ configuredRoot);
    const candidate = join(root, path);
    const file = realpathSync(/* turbopackIgnore: true */ candidate);
    const within = relative(root, file);
    if (!within || isAbsolute(within) || within === ".." || within.startsWith(`..${sep}`)) throw Error("Document outside repository");
    const stat = statSync(/* turbopackIgnore: true */ file);
    if (!stat.isFile() || stat.size > 5 * 1024 * 1024) throw Error("Invalid document file");
    const content = cleanMarkdown(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(/* turbopackIgnore: true */ file)));
    return { entry, content, version: markdownVersion(content), updated: stat.mtime.toISOString() };
  } catch {
    throw new DevDocsError(503, "지침 원본을 읽을 수 없습니다. 저장소 연결과 색인을 확인해 주세요.");
  }
}
