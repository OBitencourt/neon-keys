import { notFound } from "next/navigation";
import { getAdminAccess } from "@/src/lib/admin/acess";
import { demoAvailable } from "@/src/lib/eneba/catalogStore";
import CatalogImport from "@/src/components/admin/catalogImport";

export const dynamic = "force-dynamic";

export default async function ImportPage() {
  if (!demoAvailable() || !(await getAdminAccess()).isAdmin) notFound();
  return <CatalogImport />;
}
