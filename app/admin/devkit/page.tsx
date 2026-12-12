import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdminDevkit } from "@/components/admin/admin-devkit";
import { AdminLocalNotice } from "@/components/admin/admin-local-notice";
import { devkitPath } from "@/components/admin/admin-paths";
import { adminLoginPath } from "@/lib/auth/config";
import { appConfig } from "@/lib/config/app";
import { getRenderAuth } from "@/lib/auth/render";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: `배포키트 운영 · ${appConfig.name}`, robots: { index: false, follow: false } };

export default async function AdminDevkitPage() {
  const auth = await getRenderAuth();
  if (auth.kind === "local") return <AdminLocalNotice />;
  if (auth.kind === "denied") {
    if (auth.status === 401) redirect(adminLoginPath({ next: devkitPath }));
    redirect(adminLoginPath({ error: auth.status === 403 ? "forbidden" : "unavailable" }));
  }
  return <AdminDevkit email={auth.email} />;
}
