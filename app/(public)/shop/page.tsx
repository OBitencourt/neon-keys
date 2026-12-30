import { getProducts } from "@/src/lib/products";
import ShopClient from "./ShopClient";

export const dynamic = "force-dynamic";

export default async function ShopPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const products = await getProducts("shop");
  const params = await searchParams;
  const value = (key: string) => typeof params[key] === "string" ? params[key].trim().slice(0, 200) : "";
  const query = { search: value("q"), sort: value("sort"), genre: value("genre"), platform: value("platform") };
  return <ShopClient key={JSON.stringify(query)} products={products} {...query} />;
}
