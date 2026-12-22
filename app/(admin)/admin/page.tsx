import { notFound } from "next/navigation";
import { getAdminAccess } from "@/src/lib/admin/acess";
import { overview } from "@/src/lib/admin/catalog";
import Dashboard from "@/src/components/admin/dashboard";

export default async function AdminPage() {
  if (!(await getAdminAccess()).isAdmin) notFound();
  return <Dashboard data={await overview()} />;
}
