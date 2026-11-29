import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, backup } from "node:sqlite";
import { createClient } from "@supabase/supabase-js";
import { byTab, DevDocsError } from "../lib/dev-docs/model";
import { controlDirectory, documentSource, loadProjects, type Project, type ProjectView } from "../lib/dev-docs/projects";
import type { PublishedEntry } from "../lib/dev-docs/published-schema";
import { withDevDocs } from "../lib/dev-docs/store";

async function sourceSnapshot(project: Project) {
  const file = "controller.sqlite";
  const source = new DatabaseSync(join(controlDirectory(), file), { readOnly: true });
  const copy = await mkdtemp(join(tmpdir(), "dream-dev-docs-publish-"));
  try {
    await backup(source, join(copy, file));
    return withDevDocs(project, store => store.publication(), copy);
  } finally {
    source.close();
    for (const entry of await readdir(copy)) await rm(join(copy, entry));
    await rmdir(copy);
  }
}

async function main() {
  const [projectId, mode = "--check", ...extra] = process.argv.slice(2);
  if (!projectId || extra.length || !["--check", "--apply", "--sync"].includes(mode)) {
    throw new Error("Usage: publish-dev-docs <project-id> [--check|--apply|--sync]");
  }
  const project = loadProjects().find(project => project.id === projectId);
  if (!project) throw new Error("Project is not registered in the Controller");
  const { id, name, programs, documents } = project;
  const roles = project.roles.map(({ id, label, session, document }) => ({ id, label, session, document }));
  const published: ProjectView = { id, name, roles, programs, documents };
  const { data, history } = await sourceSnapshot(project);
  const refreshedAt = new Date(data.asOf).toISOString();
  const entries: PublishedEntry[] = [
    { item_key: "project", payload: { project: published, refreshedAt } },
    { item_key: "work", payload: data },
    { item_key: "history", payload: history },
  ];
  const unavailable: string[] = [];
  for (const document of documents) {
    try { entries.push({ item_key: `doc:${document.id}`, payload: documentSource(project, document.id) }); }
    catch (error) {
      if (!(error instanceof DevDocsError) || error.status !== 503) throw error;
      unavailable.push(document.id);
      entries.push({ item_key: `doc:${document.id}`, payload: { unavailable: true } });
    }
  }
  const serialized = JSON.stringify(entries);
  const knownSecrets = Object.entries(process.env).filter(([name, value]) =>
    /(?:PASSWORD|TOKEN|SECRET|KEY|DB_URL)$/i.test(name) && value && value.length >= 20,
  ).map(([, value]) => value!);
  const credential = /(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-(?:proj-|ant-api\d+-)?[A-Za-z0-9_-]{35,}|AIza[A-Za-z0-9_-]{35}|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----)/;
  if (knownSecrets.some(secret => serialized.includes(secret)) || credential.test(serialized)) {
    throw new Error("Potential credential detected in the approved source. Review the local source before publishing.");
  }
  const bytes = Buffer.byteLength(serialized);
  if (bytes > 9_000_000) throw new Error("Projection exceeds the configured publication limit");
  const approval = byTab(data.tasks, "approval").length;
  const counts = {
    total: data.tasks.length, active: byTab(data.tasks, "active").length, completed: byTab(data.tasks, "completed").length,
    approval, planned: byTab(data.tasks, "planned").length, requests: data.requests.length,
    documents: documents.length - unavailable.length, unavailable, bytes,
  };
  if (mode !== "--check") {
    const marker = join(controlDirectory(), `dev-docs-publication-${id}.json`);
    const checksum = createHash("sha256").update(JSON.stringify([project.admins, published, data.tasks, data.requests, history, entries.slice(3)])).digest("hex");
    if (mode === "--sync") {
      try {
        const previous = JSON.parse(await readFile(marker, "utf8"));
        if (previous.checksum === checksum) {
          console.log(JSON.stringify({ ...counts, unchanged: true, refreshedAt: previous.refreshedAt }));
          return;
        }
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT" && !(error instanceof SyntaxError)) throw error; }
    }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("Existing Supabase URL and local service role are required");
    const client = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false },
      global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(45_000) }) } });
    const response = await client.rpc("dream_dev_docs_publish", {
      target_project: id, viewers: project.admins, captured_at: refreshedAt, entries,
    });
    if (response.error) throw new Error(`Publication failed (${response.error.code})`);
    if (response.data) {
      const temporary = `${marker}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify({ checksum, refreshedAt }), { flag: "wx" });
      await rename(temporary, marker);
    }
    console.log(JSON.stringify({ ...counts, publishedRows: response.data, refreshedAt }));
    return;
  }
  console.log(JSON.stringify({ ...counts, refreshedAt }));
}

void main().catch(error => {
  console.error(error instanceof Error ? error.message : "Publication failed");
  process.exitCode = 1;
});
