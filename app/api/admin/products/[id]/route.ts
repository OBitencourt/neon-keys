import { NextRequest, NextResponse } from "next/server";
import { Types } from "mongoose";

import { getAdminAccess } from "@/src/lib/admin/acess";
import { connectDB } from "@/src/lib/mongodb";
import { ProductModel } from "@/src/models/product";
import { ProductKeyModel } from "@/src/models/productKey";

import {
  regionLabel,
  storedAllowedCountries,
} from "@/src/config/regions";
import { inventoryTransaction } from "@/src/lib/inventory/reservations";
import { markStockChanged } from "@/src/lib/inventory/stockChange";
import { commercialIssues, unchangedIdentity } from "@/src/lib/eneba/commercialReview";
import { matchesSandbox } from "@/src/lib/eneba/account";
import { updateProductSchema } from "@/src/schemas/adminProducts";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(
  request: NextRequest,
  { params }: RouteContext,
) {
  const { isAdmin } = await getAdminAccess();

  if (!isAdmin) {
    return NextResponse.json(
      { error: "Acesso negado" },
      { status: 403 },
    );
  }

  const { id } = await params;

  if (!Types.ObjectId.isValid(id)) {
    return NextResponse.json(
      { error: "Identificador de produto inválido" },
      { status: 400 },
    );
  }

  const body = await request.json().catch(() => null);
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return NextResponse.json({ error: "Origem inválida" }, { status: 403 });
  }
  if (body?.deactivate === true) {
    await connectDB();
    const changed = await inventoryTransaction(async session => {
      const result = await ProductModel.updateOne({ _id: id, source: "manual", status: "active",
        "eneba.status": "published" }, { $set: { status: "inactive" } }, { session });
      if (result.matchedCount) await markStockChanged(id, session);
      return result.matchedCount;
    });
    return changed ? NextResponse.json({ success: true }) :
      NextResponse.json({ error: "O estado do produto mudou. Atualize a página." }, { status: 409 });
  }
  const parsed = updateProductSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Dados do produto inválidos", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  await connectDB();

  const product = await ProductModel.findOne({
    _id: id,
    source: "manual",
  });

  if (!product) {
    return NextResponse.json(
      { error: "Produto não encontrado" },
      { status: 404 },
    );
  }

  if (product.eneba?.status === "published") {
    return NextResponse.json(
      {
        error: "A edição de produtos publicados na Eneba está bloqueada.",
      },
      { status: 409 },
    );
  }

  const { originalPrice, status, approveCommercial, ...fields } = parsed.data;
  const review: Record<string, unknown> = {};
  if (product.eneba?.imported) {
    const issues = commercialIssues(product.eneba, parsed.data);
    const approved = !issues.length && (approveCommercial ||
      (product.eneba.commercialApproved && unchangedIdentity(product, parsed.data)));
    if (approveCommercial && issues.length) {
      return NextResponse.json({ error: "Confirme a plataforma, a região, a associação, o anúncio e os dados comerciais." }, { status: 409 });
    }
    if (status === "active" && (!approved || !product.eneba.commercialApproved ||
        !unchangedIdentity(product, parsed.data) || process.env.ENEBA_ENV !== "sandbox" ||
        process.env.VERCEL_ENV === "production" || !matchesSandbox(product.eneba, process.env.ENEBA_AUTH_ID))) {
      return NextResponse.json({ error: "A ativação exige aprovação prévia e uma associação verificada. Os testes sintéticos ficam inativos." }, { status: 409 });
    }
    review["eneba.commercialApproved"] = Boolean(approved);
    review["eneba.reviewReasons"] = approved ? [] : [...new Set([...issues, "edition", "verifyAssociation"])];
  }

  if (status === "active" && product.status !== "active") {
    const availableKeys = await ProductKeyModel.countDocuments({
      productId: product._id,
      status: "available", deliveredAt: null, reservationItemId: null,
    });

    if (availableKeys === 0) {
      return NextResponse.json(
        { error: "Adicione pelo menos uma chave disponível antes de ativar." },
        { status: 409 },
      );
    }
  }

  try {
    const updated = await inventoryTransaction(async session => {
      const result = await ProductModel.updateOne(
        {
          _id: product._id, source: "manual", updatedAt: product.updatedAt,
          $nor: [
            { "eneba.status": "published" },
            { "eneba.status": "creating", "eneba.auctionId": null },
          ],
        },
        {
          $set: {
            ...fields,
            ...review,
            region: regionLabel(fields),
            allowedCountries: storedAllowedCountries(fields),
            status,
            ...(originalPrice !== null ? { originalPrice } : {}),
          },
          ...(originalPrice === null
            ? { $unset: { originalPrice: "" } }
            : {}),
        },
        { runValidators: true, session },
      );
      if (result.matchedCount && status !== product.status) await markStockChanged(id, session);
      return result;
    });

    if (!updated.matchedCount) {
      return NextResponse.json({ error: "O produto mudou ou a criação está em curso. Atualize a página." }, { status: 409 });
    }
    return NextResponse.json({
      success: true,
      productId: id,
    });
  } catch {
    console.error("Product update failed");

    return NextResponse.json(
      { error: "Não foi possível atualizar o produto" },
      { status: 500 },
    );
  }
}