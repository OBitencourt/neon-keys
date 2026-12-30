import { NextRequest, NextResponse } from "next/server";
import { accountRef } from "@/src/lib/eneba/account";
import { randomUUID } from "node:crypto";

import { getAdminAccess } from "@/src/lib/admin/acess";
import { connectDB } from "@/src/lib/mongodb";

import { ProductModel } from "@/src/models/product";
import { ProductKeyModel } from "@/src/models/productKey";

import { createProductSchema } from "@/src/schemas/adminProducts";
import { regionLabel, storedAllowedCountries } from "@/src/config/regions";

import { inventoryTransaction } from "@/src/lib/inventory/reservations";
import { insertProductKeys } from "@/src/lib/inventory/addKey";

function slugify(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export async function POST(request: NextRequest) {
  const { isAdmin } = await getAdminAccess();

  if (!isAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const parsed = createProductSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Dados inválidos",
        details: parsed.error.flatten(),
      },
      { status: 400 },
    );
  }

  const data = parsed.data;
  if (data.eneba?.syncEnabled && (process.env.ENEBA_ENV === "production" || process.env.VERCEL_ENV === "production")) {
    return NextResponse.json({ error: "Desmarque a sincronização. Em produção, associe apenas anúncios existentes." },
      { status: 409 });
  }
  const region = regionLabel(data);

  await connectDB();

  try {
    await ProductKeyModel.init();
    const baseSlug = slugify(`${data.name}-${data.platform}-${region}`);

    const product = await inventoryTransaction(async (session) => {
      const [created] = await ProductModel.create([{
          name: data.name,
          slug: `${baseSlug || "game"}-${randomUUID().slice(0, 8)}`,

          description: data.description,
          platform: data.platform,
          genre: data.genre,
          region,
          regionPreset: data.regionPreset,
          includedCountries: data.includedCountries,

          image: data.image,
          heroImage: data.heroImage,
          gallery: data.gallery,

          salePrice: data.salePrice,
          originalPrice: data.originalPrice ?? undefined,

          steamAppId: data.steamAppId ?? undefined,
          excludedCountries: data.excludedCountries,
          allowedCountries: storedAllowedCountries(data),

          source: "manual",
          type: "Game",

          status: data.keys.length ? "active" : "inactive",

          eneba: {
            ...(data.eneba?.syncEnabled ? {
              environment: "sandbox",
              accountRef: accountRef("sandbox", process.env.ENEBA_AUTH_ID),
            } : {}),
            productId: data.eneba?.syncEnabled ? data.eneba.productId : null,

            syncEnabled: data.eneba?.syncEnabled ?? false,

            // Ainda não significa que o anúncio foi criado.
            status: data.eneba?.syncEnabled ? "pending" : "unpublished",
          },
      }], { session });
      await insertProductKeys(created._id.toString(), data.keys, session);
      return created;
    });

    return NextResponse.json({
      id: product._id.toString(),
      keysSaved: data.keys.length,
      status: product.status,
      eneba: {
        syncEnabled: product.eneba.syncEnabled,
        productId: product.eneba.productId,
        status: product.eneba.status,
      },
    }, { status: 201 });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === 11000) {
      return NextResponse.json({ error: "Produto ou chave já registado" }, { status: 409 });
    }
    return NextResponse.json({ error: "Não foi possível criar o produto" }, { status: 500 });
  }
}
