import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AdminDevDocs, type DevDocsQuery } from "@/components/admin/admin-dev-docs";
import { adminLoginPath } from "@/lib/auth/config";
import { getRenderAuth } from "@/lib/auth/render";
import { devDocsPath, tabs } from "@/lib/dev-docs/model";
import { accessibleProjects } from "@/lib/dev-docs/projects";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata: Metadata = { title: "개발 문서 관리 · Dream AI Studio", robots: { index: false, follow: false } };

export default async function DevDocsPage({ params, searchParams }: {
  params: Promise<{ tab?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await getRenderAuth();
  const segments = (await params).tab ?? [];
  const tab = tabs.find(([value]) => value === (segments[0] ?? "overview"))?.[0];
  if (!tab || segments.length > 1) notFound();
  const raw = await searchParams;
  const query = Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === "string")) as DevDocsQuery;
  if (auth.kind !== "verified") {
    const next = `${devDocsPath}/${tab}${Object.keys(query).length ? "?" + new URLSearchParams(query) : ""}`;
    redirect(auth.kind === "denied" && auth.status === 403
      ? adminLoginPath({ error: "forbidden" }) : auth.kind === "denied" && auth.status === 503
        ? adminLoginPath({ error: "unavailable" }) : adminLoginPath({ next }));
  }
  let projects: ReturnType<typeof accessibleProjects> = [];
  let sourceError = false;
  try { projects = accessibleProjects(auth.userId); } catch { sourceError = true; }
  const project = query.project ? projects.find(item => item.id === query.project) : projects[0];
  if (!sourceError && query.project && !project) notFound();
  return <AdminDevDocs email={auth.email} projects={projects} project={project} tab={tab} query={query} sourceError={sourceError} />;
}
