import type { Metadata } from "next";
import { AdminStandalone } from "@/components/admin/admin-standalone";
import { GeneratedContentManager } from "@/components/admin/generated-content-manager";
import { contentManagementPath } from "@/components/admin/admin-paths";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "콘텐츠 관리", robots: { index: false, follow: false } };

export default function ContentManagementPage() {
  return <AdminStandalone path={contentManagementPath} page="contents">
    {() => <GeneratedContentManager />}
  </AdminStandalone>;
}
