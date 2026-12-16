import type { Metadata } from "next";
import { AdminStandalone } from "@/components/admin/admin-standalone";
import { SnsBlogPrograms } from "@/components/admin/sns-blog-programs";
import { snsBlogPath, snsPrograms } from "@/components/admin/admin-paths";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "SNS/블로그관리", robots: { index: false, follow: false } };

export default async function SnsBlogPage({ searchParams }: { searchParams: Promise<{ platform?: string | string[] }> }) {
  const { platform } = await searchParams;
  const program = snsPrograms.find(({ id }) => id === platform);
  const path = program ? `${snsBlogPath}?platform=${program.id}` : snsBlogPath;
  return <AdminStandalone key={program?.id} path={path} page="sns-blog" platform={program?.id}>
    {(account) => <SnsBlogPrograms account={account} />}
  </AdminStandalone>;
}
