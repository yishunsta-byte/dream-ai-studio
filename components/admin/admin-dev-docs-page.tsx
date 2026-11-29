import { notFound, redirect } from "next/navigation";
import { AdminDevDocs, type DevDocsQuery } from "@/components/admin/admin-dev-docs";
import { adminLoginPath } from "@/lib/auth/config";
import { getRenderAuth } from "@/lib/auth/render";
import { devDocsPath, tabs } from "@/lib/dev-docs/model";
import { accessibleProjects } from "@/lib/dev-docs/projects";

export async function renderAdminDevDocs(raw: Record<string, string | string[] | undefined>, requestedTab: string) {
  const auth = await getRenderAuth();
  const tab = tabs.find(([value]) => value === requestedTab)?.[0];
  if (!tab) notFound();
  const query = Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string] =>
    typeof entry[1] === "string" && entry[0] !== "devDocsTab")) as DevDocsQuery;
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
