import { NextRequest, NextResponse } from "next/server";
import { Types } from "mongoose";

import { getAdminAccess } from "@/src/lib/admin/acess";
import { connectDB } from "@/src/lib/mongodb";
import { ProductModel } from "@/src/models/product";
import { ProductKeyModel } from "@/src/models/productKey";

import {
  regionLabel,
  storedAllowedCountries,
  validateRegion,
} from "@/src/config/regions";
import { inventoryTransaction } from "@/src/lib/inventory/reservations";
import { markStockChanged } from "@/src/lib/inventory/stockChange";
import { commercialIssues, reviewMessage, unchangedIdentity } from "@/src/lib/eneba/commercialReview";
import { canActivateImport } from "@/src/lib/eneba/account";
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
    const labels: Record<string, string> = {
      name: "Nome", platform: "Plataforma", genre: "Género", description: "Descrição",
      salePrice: "Preço de venda", originalPrice: "Preço original", gallery: "Galeria de imagens",
      image: "URL HTTPS da capa", heroImage: "URL HTTPS de destaque", steamAppId: "Steam App ID",
      regionPreset: "Região", includedCountries: "Países incluídos", excludedCountries: "Região e países de ativação",
    };
    const fields = [...new Set(parsed.error.issues.map(i => labels[String(i.path[0])] ?? "Dados do produto"))];
    return NextResponse.json(
      { error: fields.join(", ") + ". Verifique os valores indicados.", details: parsed.error.flatten() },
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

  const published = product.eneba?.status === "published";
  if (published && (!product.eneba.imported || !unchangedIdentity(product, parsed.data))) {
    return NextResponse.json(
      {
        error: "Não pode alterar a identidade de um produto com sincronização ativa.",
      },
      { status: 409 },
    );
  }

  const { originalPrice, status, approveCommercial, ...fields } = parsed.data;
  if (!product.eneba?.imported && (!fields.salePrice || validateRegion(fields))) {
    return NextResponse.json({ error: "Confirme o preço de venda e os países de ativação." }, { status: 400 });
  }
  const review: Record<string, unknown> = {};
  if (product.eneba?.imported) {
    const issues = commercialIssues(product.eneba, parsed.data);
    const approved = !issues.length && (approveCommercial ||
      (product.eneba.commercialApproved && unchangedIdentity(product, parsed.data)));
    if ((approveCommercial || status === "active" || published) && issues.length) {
      return NextResponse.json({ error: reviewMessage(issues), issues }, { status: 409 });
    }
    if (status === "active" && (product.type !== "Game" || !canActivateImport(product.eneba))) {
      return NextResponse.json({ error: "Verifique a conta e as referências do anúncio comercial. Os testes ficam inativos." }, { status: 409 });
    }
    if ((status === "active" || published) && !approved) {
      return NextResponse.json({ error: "Confirme a edição e as restrições de ativação para aprovar o produto." }, { status: 409 });
    }
    review["eneba.commercialApproved"] = Boolean(approved);
    review["eneba.reviewReasons"] = approved ? [] : [...new Set([...issues, "edition", "verifyAssociation"])];
  }

  if (status === "active" && product.status !== "active" && !product.eneba?.imported) {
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
            ...(!published ? [{ "eneba.status": "published" }] : []),
            { "eneba.status": "creating", "eneba.auctionId": null },
            { "eneba.declarationIntent": { $exists: true } },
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
      if (result.matchedCount && status !== product.status && product.eneba?.syncEnabled) {
        await markStockChanged(id, session);
      }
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
