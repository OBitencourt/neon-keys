import { notFound } from "next/navigation";
import { getAdminAccess } from "@/src/lib/admin/acess";
import { Types } from "mongoose";

import { connectDB } from "@/src/lib/mongodb";
import { presentProduct } from "@/src/lib/admin/catalog";
import { availableQuantities } from "@/src/lib/inventory/availability";
import { ProductModel } from "@/src/models/product";
import EditProductForm from "@/src/components/admin/editProductForm";
import { REGION_KEYS, type RegionKey } from "@/src/config/regions";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function EditProductPage({ params }: PageProps) {
  const { id } = await params;

  if (!Types.ObjectId.isValid(id)) {
    notFound();
  }

  if (!(await getAdminAccess()).isAdmin) notFound();
  await connectDB();

  const product = await ProductModel.findOne({
    _id: id,
    source: "manual",
  }).lean();

  if (!product) {
    notFound();
  }

  const quantities = await availableQuantities([product._id]);
  const inventory = presentProduct({
    _id: id, name: product.name, platform: product.platform, region: product.region,
    salePrice: product.salePrice, status: product.status, eneba: product.eneba,
    image: product.image, hasDescription: Boolean(product.description?.trim()),
    counts: {}, available: quantities.get(id) ?? 0,
  });

  return (
    <EditProductForm
      inventory={inventory}
      product={{
        id: product._id.toString(),
        name: product.name,
        description: product.description ?? "",
        platform: product.platform,
        genre: product.genre,
        regionPreset: REGION_KEYS.includes(product.regionPreset as RegionKey)
          ? (product.regionPreset as RegionKey)
          : product.eneba?.imported ? "CUSTOM" : "GLOBAL",
        includedCountries: product.includedCountries ?? [],
        salePrice: product.salePrice,
        originalPrice: product.originalPrice ?? null,
        image: product.image ?? "",
        heroImage: product.heroImage ?? "",
        gallery: product.gallery ?? [],
        steamAppId: product.steamAppId ?? null,
        excludedCountries: product.excludedCountries ?? [],
        status: product.status,
        publishedOnEneba: product.eneba?.status === "published" && !product.eneba?.imported,
      }}
    />
  );
}
