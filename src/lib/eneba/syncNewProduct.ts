import "server-only";
import { Types } from "mongoose";
import { matchesSandbox, productionSeller } from "./account";

import { connectDB, getDb } from "@/src/lib/mongodb";
import { hasLocalReservations } from "./declaration";
import { ProductModel } from "@/src/models/product";
import { createHash } from "node:crypto";
import { availableQuantities } from "@/src/lib/inventory/availability";
import { readListing, sellerStock } from "./stock";
import { inspectAuction, type AuctionReference } from "./reconcile";
import { searchEnebaCatalog, type EnebaCatalogProduct } from "./searchCatalog";
import { enebaGraphQL } from "@/src/lib/eneba/client";
import { canCreateSandboxAuction, createEnebaAuction } from "./createAuction";
import {
  normalizeValue,
  getPlatformMatch,
  getRegionMatch,
} from "@/src/utils/regionNormalizer";

const GET_PRODUCT = `
  query GetEnebaProduct($productId: S_Uuid!) {
    S_product(productId: $productId) {
      id name isSellable
      drm { slug }
      regions { code }
      type { value }
    }
  }
`;

type SyncOptions = {
  checkOnly?: boolean;
  productId?: string;
  review?: string;
  confirmRegion?: boolean;
};

function recordIssue(code: "rejected" | "check_listing" | "uncertain") {
  return { $push: { "eneba.issues": { $each: [{ code, at: new Date() }], $slice: -10 } } };
}

export async function syncNewProductToEneba(
  productId: string,
  options: SyncOptions = {},
) {
  // Consulta administrativa em Production. Nenhuma reserva, correção ou publicação.
  if (process.env.ENEBA_ENV === "production") {
    const seller = productionSeller();
    const db = await getDb();
    if (db.databaseName !== seller.database) throw new Error("Unexpected inventory database");
    const products = db.collection("products");
    const record = await products.findOne({
      _id: new Types.ObjectId(productId), source: "manual", type: "Game",
      "eneba.imported": true, "eneba.environment": "production", "eneba.accountRef": seller.accountRef,
    }, { projection: { eneba: 1, status: 1 } });
    if (!record) return { status: "needs_review", reason: "Associação comercial não encontrada." };
    const { auctionId, productId: catalogId } = record.eneba;
    if (!auctionId || !catalogId || await products.countDocuments({
      "eneba.environment": "production", "eneba.accountRef": seller.accountRef,
      $or: [{ "eneba.auctionId": auctionId }, { "eneba.productId": catalogId }],
    }, { limit: 2 }) !== 1) {
      return { status: "needs_review", reason: "Associação comercial ausente ou ambígua." };
    }
    const remote = await readListing(record.eneba);
    const inspection = options.checkOnly ? {
      auctionId: remote.id, status: remote.status, enabled: remote.enabled,
      onHand: remote.onHand, onHold: remote.onHold, declaredStock: remote.declaredStock,
      unitsSold: remote.unitsSold, localStatus: record.status,
      approved: record.eneba.commercialApproved === true, syncEnabled: record.eneba.syncEnabled === true,
      localReservationsPending: await hasLocalReservations(db, record._id),
    } : undefined;
    if (remote.declaredStock === null || !record.eneba.syncEnabled || record.eneba.status !== "published") {
      return { status: "needs_review", inspection, reason: "Associação verificada. Declaração ou sincronização ainda pendente." };
    }
    return { status: "published", inspection };
  }
  if (process.env.ENEBA_ENV !== "sandbox" || process.env.VERCEL_ENV === "production") {
    throw new Error("Sandbox only");
  }

  await connectDB();

  const product = await ProductModel.findById(productId);

  if (!product) {
    throw new Error("Product not found");
  }

  if (!product.eneba?.syncEnabled) {
    return { status: "unpublished" };
  }

  const mapping = product.eneba;
  if (mapping.imported || !matchesSandbox(mapping, process.env.ENEBA_AUTH_ID)) {
    return { status: "needs_review", reason: "Verify Sandbox environment and seller account." };
  }
  const filter = {
    _id: product._id,
    updatedAt: product.updatedAt,
    "eneba.syncEnabled": true,
    "eneba.environment": "sandbox",
    "eneba.accountRef": mapping.accountRef,
    "eneba.imported": { $ne: true },
    "eneba.productId": mapping.productId ?? null,
    "eneba.auctionId": mapping.auctionId ?? null,
    "eneba.actionId": mapping.actionId ?? null,
    "eneba.status": mapping.status,
  };
  const changed = { status: "conflict", reason: "Product changed. Refresh and check again." };
  const majority = { writeConcern: { w: "majority" as const } };

  async function reconcile(ref: AuctionReference & { status: string }, version: Date) {
    const result = await inspectAuction(ref, product);
    // Uma criação concorrente pode ainda estar a guardar os IDs.
    if (!ref.auctionId && !ref.actionId) return result;
    if (result.status !== ref.status) {
      const saved = await ProductModel.updateOne({
        ...filter, updatedAt: version,
        "eneba.productId": ref.productId,
        "eneba.auctionId": ref.auctionId ?? null,
        "eneba.actionId": ref.actionId ?? null,
        "eneba.status": ref.status,
      }, {
        $set: {
          "eneba.status": result.status,
          ...(result.status === "published" ? {
            "eneba.lastSyncedAt": new Date(), "eneba.stockSync.pending": true,
            "eneba.stockSync.nextAt": new Date(),
          } : {}),
        },
        ...(result.status === "failed" && recordIssue("rejected")),
        ...(result.status === "needs_review" && recordIssue("check_listing")),
      }, majority);
      if (!saved.matchedCount) return changed;
    }
    return result;
  }

  // Uma operação iniciada nunca regressa ao caminho de criação.
  if (mapping.status !== "pending" || mapping.auctionId || mapping.actionId) {
    if (!mapping.productId || mapping.status === "failed" || mapping.status === "unpublished") {
      return { status: mapping.status };
    }
    return reconcile(mapping, product.updatedAt);
  }

  const pending = (reason: string) => ({ status: "pending", reason });
  if (options.checkOnly) return pending("No creation in progress");
  if (product.source !== "manual" || product.status !== "active" || product.type !== "Game") {
    return pending("Activate a manual game with available stock first");
  }

  const catalogId = options.productId ?? mapping.productId;
  if (!catalogId) {
    const candidates = await searchEnebaCatalog(product.name);
    return {
      ...pending("Select a matching catalog product"),
      candidates: candidates.filter((candidate) =>
        candidate.isSellable && normalizeValue(candidate.name) === normalizeValue(product.name) &&
        getPlatformMatch(product.platform, candidate.drm?.slug ?? null) &&
        normalizeValue(candidate.type?.value ?? "") === "game" &&
        getRegionMatch(product, candidate.regions.map(({ code }) => code)) !== "mismatch"),
    };
  }

  const { S_product: remote } = await enebaGraphQL<{
    S_product: Omit<EnebaCatalogProduct, "slug"> | null;
  }>(GET_PRODUCT, { productId: catalogId });

  if (!remote || remote.id !== catalogId || remote.isSellable !== true ||
      !remote.name || normalizeValue(product.name) !== normalizeValue(remote.name) ||
      !getPlatformMatch(product.platform, remote.drm?.slug ?? null) ||
      normalizeValue(remote.type?.value ?? "") !== "game") {
    return pending("Check sellability, game, edition, platform and product type");
  }

  const codes = (remote.regions ?? []).map((r) => r?.code ?? "");
  const region = getRegionMatch(product, codes);
  if (region === "mismatch") return pending("Incompatible region");

  if (region === "review") {
    const review = createHash("sha256")
      .update(JSON.stringify([
        productId, product.updatedAt, catalogId, codes,
        product.regionPreset, product.includedCountries, product.excludedCountries,
      ]))
      .digest("hex");
    if (!options.confirmRegion || options.review !== review) {
      return {
        ...pending("Region confirmation required"),
        review, catalogId,
        details: [product.name, product.platform, product.regionPreset,
          "included " + (product.includedCountries?.join(", ") || "—"),
          "excluded " + (product.excludedCountries?.join(", ") || "—"),
          "Eneba " + (codes.join(", ") || "unknown"), catalogId].join(" · "),
      };
    }
  }

  const quantities = await availableQuantities([product._id]);
  const stock = quantities.get(String(product._id)) ?? 0;
  if (stock < 1) return pending("No available keys");
  if (!canCreateSandboxAuction()) return pending("Sandbox creation disabled");

  const existing = await sellerStock({ productId: catalogId });
  if (existing.auctions.length || existing.next) {
    return pending("Seller stock already contains this product. Verify manually");
  }

  // A escrita durável antecede a única tentativa de mutação. A versão
  // impede criar após uma edição ou confirmação regional desatualizada.
  const claimed = await ProductModel.findOneAndUpdate(
    { ...filter, source: "manual", status: "active", type: "Game" },
    { $set: {
      "eneba.status": "creating",
      "eneba.productId": catalogId,
      "eneba.submittedStock": stock,
    } },
    { ...majority, new: true },
  );
  if (!claimed) return changed;

  const creating = {
    ...filter, updatedAt: claimed.updatedAt,
    "eneba.productId": catalogId, "eneba.status": "creating",
  };
  try {
    // Verificar DEPOIS da aquisição. Dois produtos locais para o mesmo
    // catálogo não podem ambos obter uma leitura sem o outro pedido.
    const other = await ProductModel.exists({
      _id: { $ne: product._id },
      "eneba.environment": { $in: ["sandbox", null] },
      "eneba.productId": catalogId,
      $or: [
        { "eneba.status": { $in: ["creating", "published", "needs_review", "failed"] } },
        { "eneba.auctionId": { $ne: null } },
        { "eneba.actionId": { $ne: null } },
      ],
    });
    if (other) throw new Error("Existing local auction claim");

    const result = await createEnebaAuction({
      enebaProductId: catalogId, price: product.salePrice, stock,
    });

    const saved = await ProductModel.findOneAndUpdate(creating, {
      $set: { "eneba.auctionId": result.auctionId, "eneba.actionId": result.actionId },
    }, { ...majority, new: true });
    if (!saved) return changed;
    return reconcile(saved.eneba, saved.updatedAt).catch(() => ({
      status: "creating", reason: "Could not verify yet. Check again later.",
    }));
  } catch {
    // Um timeout também pode ocorrer depois de a Eneba aceitar o pedido.
    await ProductModel.updateOne(creating, {
      $set: { "eneba.status": "needs_review" },
      ...recordIssue("uncertain"),
    }, majority).catch(() => undefined);
    return { status: "needs_review", reason: "Verify remote auction before retrying" };
  }
}
