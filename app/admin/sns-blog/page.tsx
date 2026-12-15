import type { Metadata } from "next";
import { AdminStandalone } from "@/components/admin/admin-standalone";
import { SnsBlogPrograms } from "@/components/admin/sns-blog-programs";
import { snsBlogPath } from "@/components/admin/admin-paths";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "SNS/블로그관리", robots: { index: false, follow: false } };

export default function SnsBlogPage() {
  return <AdminStandalone path={snsBlogPath} page="sns-blog">
    {(account) => <SnsBlogPrograms account={account} />}
  </AdminStandalone>;
}
