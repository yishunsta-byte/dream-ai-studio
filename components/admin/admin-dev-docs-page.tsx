import { notFound, redirect } from "next/navigation";
import { AdminDevDocs, type DevDocsQuery } from "@/components/admin/admin-dev-docs";
import { adminLoginPath } from "@/lib/auth/config";
import { getRenderAuth } from "@/lib/auth/render";
import { devDocsPath, tabs } from "@/lib/dev-docs/model";
import { readProjects, type DevDocsAccess } from "@/lib/dev-docs/read";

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
  let projects: DevDocsAccess[] = [];
  let sourceError = false;
  try { projects = await readProjects(auth.userId); } catch { sourceError = true; }
  const access = query.project ? projects.find(item => item.project.id === query.project) : projects[0];
  if (!sourceError && query.project && !access) notFound();
  return <AdminDevDocs email={auth.email} projects={projects.map(item => item.project)}
    access={access} tab={tab} query={query} sourceError={sourceError} />;
}
