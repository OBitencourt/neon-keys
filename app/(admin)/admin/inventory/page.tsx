import CatalogPage from "@/src/components/admin/catalogPage";
import type { Filters } from "@/src/lib/admin/catalog";

export default function Page({ searchParams }: { searchParams: Promise<Filters> }) {
  return <CatalogPage section="inventory" searchParams={searchParams} />;
}
