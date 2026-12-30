
import "server-only";

import { Types } from "mongoose";
import { connectDB, db } from "@/src/lib/mongodb";

import { ProductModel } from "@/src/models/product";
import { availableQuantities } from "@/src/lib/inventory/availability";

import type { Product, GameGenre } from "@/src/types/product";

type ProductRow = {
  _id: Types.ObjectId;
  source?: "manual" | "supplier";
  name: string;
  image?: string;
  heroImage?: string;
  gallery?: string[];
  platform: string;
  salePrice: number;
  originalPrice?: number;
  genre: GameGenre;
  region: string;
  rating?: number;
  reviewsCount?: number;
  description?: string;
  allowedCountries?: string[];
  excludedCountries?: string[];
  steamAppId?: number | null;
};

// Transforma o documento do MongoDB no Product do frontend.
function present(row: ProductRow, quantity: number): Product {
  return {
    id: row._id.toString(),
    name: row.name,

    // Images
    image: row.image && row.image !== "/" ? row.image : "",
    heroImage: row.heroImage ?? "",
    gallery: [...new Set(row.gallery ?? [])].filter((url) =>
      url.startsWith("https://") || (url.startsWith("/") && !url.startsWith("//"))),

    // Game information
    platform: row.platform,
    genre: row.genre,
    type: "Game",
    steamAppId: row.steamAppId ?? null,

    // Pricing
    price: row.salePrice,
    originalPrice: row.originalPrice && row.originalPrice > row.salePrice ? row.originalPrice : undefined,

    // Region restrictions
    region: row.region,
    allowedCountries: row.allowedCountries ?? [],
    excludedCountries: row.excludedCountries ?? [],

    // Reviews
    rating: row.rating ?? 0,
    reviewsCount: row.reviewsCount ?? 0,

    // Description
    description: row.description ?? "",

    // Delivery
    delivery: "Instant Delivery",

    // Inventory
    stockStatus: quantity > 0 ? "in_stock" : "out_of_stock",
    // Product origin
    source: row.source ?? "supplier",
  };
}

// O checkout só reserva chaves próprias. Manter fornecedores visíveis sem prometer stock.
function getStockQuantities(products: ProductRow[]) {
  return availableQuantities(products.filter((row) => row.source === "manual").map((row) => row._id));
}

export async function getCartProducts(ids: string[], requested?: number[]) {
  if (!db) return [];
  await connectDB();
  const products: ProductRow[] = await ProductModel.find({
    _id: { $in: ids }, type: "Game", status: "active", source: "manual",
  }).select("name platform region source salePrice originalPrice image genre").lean();
  const quantities = await getStockQuantities(products);
  return products.map((row) => {
    const available = quantities.get(String(row._id)) ?? 0;
    const { id, name, platform, region, image, price, originalPrice, stockStatus, source } = present(row, available);
    const quantityAvailable = available >= (requested?.[ids.indexOf(id)] ?? 1);
    return { id, name, platform, region, image, price, originalPrice, quantityAvailable, stockStatus, source };
  });
}

// Busca todos os produtos ativos.
export async function getProducts(view: "home" | "shop" = "home"): Promise<Product[]> {
  if (!db) return [];
  await connectDB();

  const products = (await ProductModel.find({
    type: "Game",
    status: "active",
  })
    .select("name platform region source salePrice originalPrice image genre" +
      (view === "home" ? " heroImage gallery description rating reviewsCount" : ""))
    .sort({ createdAt: -1, _id: 1 })
    .lean()) as unknown as ProductRow[];

  if (!products.length) return [];

  const quantities = await getStockQuantities(products);

  return products.map((row) =>
    present(row, quantities.get(row._id.toString()) ?? 0),
  );
}

// Busca um produto específico pelo ObjectId.
export async function getProductById(
  id: string,
): Promise<Product | null> {
  if (!db || !Types.ObjectId.isValid(id)) return null;

  await connectDB();

  const product = (await ProductModel.findOne({
    _id: id,
    type: "Game",
    status: "active",
  }).lean()) as unknown as ProductRow | null;

  if (!product) return null;

  const quantities = await getStockQuantities([product]);

  return present(
    product,
    quantities.get(product._id.toString()) ?? 0,
  );
}
