import { getAdminAccess } from "@/src/lib/admin/acess";
import { notFound } from "next/navigation";
import { Types } from "mongoose";

import { connectDB } from "@/src/lib/mongodb";
import { ProductModel } from "@/src/models/product";
import { availableQuantities } from "@/src/lib/inventory/availability";

import ProductsAdminClient from "@/src/components/admin/productsAdminClient";

export const dynamic = "force-dynamic";

type ProductRow = {
  _id: Types.ObjectId;
  name: string;
  image?: string;
  platform: string;
  salePrice: number;
  status: string;
};

export default async function AdminProductsPage() {
  if (!(await getAdminAccess()).isAdmin) notFound();
  await connectDB();

  const products = (await ProductModel.find({
    source: "manual",
  })
    .select("name image platform salePrice status")
    .sort({ createdAt: -1 })
    .lean()) as unknown as ProductRow[];

  const quantities = await availableQuantities(products.map((product) => product._id));

  const summary = products.map((product) => ({
    id: product._id.toString(),
    name: product.name,
    image: product.image ?? "",
    platform: product.platform,
    price: product.salePrice,
    status: product.status,
    stock: quantities.get(product._id.toString()) ?? 0,
  }));

  return <ProductsAdminClient products={summary} />;
}