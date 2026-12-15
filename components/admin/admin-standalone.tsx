import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { ProtectedContent, SessionBoundary } from "@/components/auth/session-boundary";
import { adminLoginPath } from "@/lib/auth/config";
import { getRenderAuth } from "@/lib/auth/render";
import { AdminHeader } from "./admin-header";
import { AdminLocalNotice } from "./admin-local-notice";
import type { AdminStandalonePage } from "./admin-navigation";
import styles from "./admin.module.css";

export async function AdminStandalone({ path, page, children }: {
  path: string; page: AdminStandalonePage; children: (account: string) => ReactNode;
}) {
  const auth = await getRenderAuth();
  if (auth.kind === "local") return <AdminLocalNotice />;
  if (auth.kind === "denied") {
    if (auth.status === 401) redirect(adminLoginPath({ next: path }));
    redirect(adminLoginPath({ error: auth.status === 403 ? "forbidden" : "unavailable" }));
  }
  return <SessionBoundary account={auth.email}><div className={styles.console}>
    <div className={styles.workspace} data-admin-workspace>
      <AdminHeader email={auth.email} page={page} />
      <main id="main-content" className="content"><ProtectedContent>{children(auth.email)}</ProtectedContent></main>
    </div>
  </div></SessionBoundary>;
}
