import { redirect } from "next/navigation";
import { snsBlogPath } from "@/components/admin/admin-paths";

export default function RetiredDevkitPage() {
  redirect(snsBlogPath);
}
