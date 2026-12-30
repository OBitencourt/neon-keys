import { notFound } from "next/navigation";
import { getAdminAccess } from "@/src/lib/admin/acess";
import { demoAvailable } from "@/src/lib/eneba/catalogStore";
import { listProducts, type Filters } from "@/src/lib/admin/catalog";
import ProductTable from "./productTable";

export default async function CatalogPage({ searchParams, section }: {
  searchParams: Promise<Filters>; section: "products" | "inventory" | "eneba";
}) {
  if (!(await getAdminAccess()).isAdmin) notFound();
  const input = await searchParams;
  const list = (params: Filters) => listProducts(params, section === "eneba", section === "products");
  let result = await list(input);
  // Um lote pode retirar a última página dos resultados filtrados.
  const last = Math.max(1, Math.ceil(result.total / result.pageSize));
  if (result.options.page > last) result = await list({ ...input, page: String(last) });
  const { page, q, platform, status, sort, filter } = result.options;
  const filters = { q, platform, status, sort, filter };
  return <ProductTable key={JSON.stringify([filters, section])} section={section} filters={filters}
    candidates={result.candidates}
    page={page} platforms={result.platforms} pageSize={result.pageSize} total={result.total}
    rows={result.rows} showImport={demoAvailable()} />;
}
