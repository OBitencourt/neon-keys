import "server-only";
import { nonProductionDatabase } from "@/src/lib/databaseScope";
import { z } from "zod";
import { getDb, connectDB } from "@/src/lib/mongodb";
import { ProductModel } from "@/src/models/product";
import { previewContent } from "@/src/lib/admin/steam";
import { productionSeller } from "./account";
import { buildPlan, importCatalog, type CatalogStore, type Destination, type Listing, type Scope } from "./catalogImport";
import { sellerStock } from "./stock";

export async function commercialCatalog(apply = false, auctionId?: string) {
  const { database, ...scope } = productionSeller();
  if (process.env.VERCEL || (apply && process.env.ENEBA_PROD_OPERATION !== "import")) {
    throw new Error("Commercial import disabled");
  }
  const db = await getDb();
  if (db.databaseName !== database) throw new Error("Unexpected inventory database");
  const rows: Listing[] = [];
  const cursors = new Set<string>();
  let after: string | undefined;
  do {
    const page = await sellerStock({ after });
    for (const a of page.auctions) {
      if (a.onHand == null || a.onHold == null || a.unitsSold == null) throw new Error("Incomplete stock");
      rows.push({ ...scope, ...a, onHand: a.onHand, onHold: a.onHold, unitsSold: a.unitsSold,
        product: { ...a.product, slug: a.product.slug ?? "", isSellable: a.product.isSellable === true,
          regions: a.product.regions ?? [] } });
    }
    after = page.next ?? undefined;
    if (after && (cursors.has(after) || !page.auctions.length || rows.length >= 10000)) {
      throw new Error("Incomplete seller catalog");
    }
    if (after) cursors.add(after);
  } while (after);
  return persistCatalog(rows, scope, apply, false, auctionId);
}

// Operação local de metadados. Sem cliente comercial de escrita nem atualização de produtos existentes.
export async function stagingCatalog(rows: Listing[], scope: Scope) {
  if (process.env.VERCEL || process.env.VERCEL_ENV || process.env.CI ||
      process.env.ENEBA_ENV !== "sandbox" ||
      scope.environment !== "production" || (await getDb()).databaseName !== nonProductionDatabase(process.env).database) {
    throw new Error("Invalid staging import");
  }
  return persistCatalog(rows, scope, true, true);
}

async function persistCatalog(rows: Listing[], scope: Scope, apply: boolean, staging: boolean, auctionId?: string) {
  const products = (await getDb()).collection("products");
  const list = async () => await products.find({}, { projection: {
    name: 1, platform: 1, salePrice: 1, updatedAt: 1, eneba: 1,
  } }).toArray() as unknown as Destination[];
  const plan = buildPlan(rows, await list(), scope);
  const selected = plan.filter(p => p.canImport && (!staging || !p.linked) && (!auctionId || p.auctionId === auctionId));
  if (auctionId && !plan.some(p => p.auctionId === auctionId && (p.canImport || p.action === "unchanged"))) {
    throw new Error("Listing not eligible for import");
  }
  const summary = { scanned: rows.length, eligible: selected.length,
    draftsForReview: selected.filter(p => p.reviewDraft).length,
    unchanged: plan.filter(p => p.action === "unchanged").length, completed: 0, failed: 0, withSteam: 0,
    withHero: 0, withDescription: 0, withGallery: 0 };
  if (!apply || !selected.length) return summary;
  if (!(await products.indexes()).some(i => i.unique && !i.sparse && !i.partialFilterExpression &&
      Object.keys(i.key).join() === "slug")) throw new Error("Unique product slug required");
  await connectDB();
  const store: CatalogStore = {
    list,
    async create(draft) {
      if (draft.status !== "inactive" || draft.eneba.syncEnabled || draft.eneba.commercialApproved) {
        throw new Error("Unexpected draft state");
      }
      const match = draft.platform === "Steam" ? await previewContent(draft).catch(() => null) : null;
      const content = match?.automatic ? match.additions : {};
      if (!z.uuid().safeParse(draft.eneba.auctionId).success || !z.uuid().safeParse(draft.eneba.productId).success ||
          await products.findOne({ $or: [{ "eneba.productId": draft.eneba.productId },
            { "eneba.auctionId": draft.eneba.auctionId }] }, { projection: { _id: 1 } })) {
        throw new Error("Invalid or conflicting association");
      }
      // O índice único do slug determinístico arbitra duas importações concorrentes.
      await new ProductModel({ ...draft, ...content }).save({ w: "majority" });
      if (content.image) summary.withSteam++;
      if (content.heroImage) summary.withHero++;
      if (content.description) summary.withDescription++;
      if (content.gallery?.length) summary.withGallery++;
      summary.completed++;
      if (staging && summary.completed % 25 === 0) console.log("Rascunhos guardados", summary.completed, "capas", summary.withSteam);
    },
    async update(previous, metadata) {
      if (staging) throw new Error("Staging import is insert-only");
      const ref = previous.eneba!;
      const updated = await ProductModel.updateOne({
        _id: previous._id, updatedAt: previous.updatedAt, "eneba.imported": true,
        "eneba.environment": scope.environment, "eneba.accountRef": scope.accountRef,
        "eneba.auctionId": ref.auctionId, "eneba.productId": ref.productId,
        "eneba.identity": ref.identity, "eneba.declarationIntent": { $exists: false },
      }, { $set: { "eneba.slug": metadata.slug, "eneba.referenceCents": metadata.referenceCents,
        "eneba.commercialStatus": metadata.commercialStatus } },
      { runValidators: true, writeConcern: { w: "majority" } });
      if (!updated.matchedCount) throw new Error("Concurrent product change");
    },
  };
  const result = await importCatalog(rows, scope, store, selected.map(p => p.auctionId), false);
  return { ...summary, completed: result.completed, failed: result.failed.length };
}
