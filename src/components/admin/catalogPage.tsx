import { notFound } from "next/navigation";
import { getAdminAccess } from "@/src/lib/admin/acess";
import { demoAvailable } from "@/src/lib/eneba/catalogStore";
import { listProducts, type Filters } from "@/src/lib/admin/catalog";
import ProductTable from "./productTable";

export default async function CatalogPage({ searchParams, section }: {
  searchParams: Promise<Filters>; section: "products" | "inventory" | "eneba";
}) {
  if (!(await getAdminAccess()).isAdmin) notFound();
  const result = await listProducts(await searchParams, section === "eneba");
  const { page, q, platform, status, sort, filter } = result.options;
  const filters = { q, platform, status, sort, filter };
  return <ProductTable key={JSON.stringify([filters, page, section])} section={section} filters={filters}
    page={page} platforms={result.platforms} pageSize={result.pageSize} total={result.total}
    rows={result.rows} showImport={demoAvailable()} />;
}
