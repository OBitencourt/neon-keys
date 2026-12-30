import "server-only";
import { nonProductionDatabase } from "@/src/lib/databaseScope";
import { getDb, connectDB } from "@/src/lib/mongodb";
import { demoScope } from "./catalogDemo";
import type { CatalogStore, Destination } from "./catalogImport";

export function demoAvailable() {
  return process.env.ENEBA_ENV === "sandbox" &&
    (process.env.VERCEL_ENV === "preview" ||
      (!process.env.VERCEL_ENV && process.env.NODE_ENV === "development"));
}

export function demoWritesAllowed() {
  return demoAvailable() && process.env.ENEBA_ALLOW_SYNTHETIC_IMPORT === "true";
}

// A simulação usa uma cópia por pedido. A persistência é exclusiva do lote
// sintético e tem de ser autorizada em separado. Sem inventário ou chamadas externas.
export async function demoStore(persist = false): Promise<CatalogStore> {
  if (!demoAvailable() || (persist && !demoWritesAllowed())) throw new Error("Disabled");
  const db = await getDb();
  if (db.databaseName !== nonProductionDatabase(process.env).database) throw new Error("Invalid destination");
  const documents = await db.collection("products").find({}, {
    projection: { name: 1, platform: 1, salePrice: 1, updatedAt: 1, eneba: 1 },
  }).toArray() as unknown as Destination[];

  if (persist) await connectDB();
  return {
    async list() { return documents; },
    async create(draft) {
      if (draft.eneba.environment !== demoScope.environment ||
          draft.eneba.accountRef !== demoScope.accountRef || !draft.eneba.auctionId.startsWith("demo-")) {
        throw new Error("Unexpected origin");
      }
      // O slug determinístico usa o índice único existente. Não fazer upsert
      // sobre um documento que possa ter sido editado em paralelo.
      if (persist) {
        const { ProductModel } = await import("@/src/models/product");
        await ProductModel.create(draft);
      }
      documents.push(draft);
    },
    async update(previous, metadata) {
      if (previous.eneba?.accountRef !== demoScope.accountRef ||
          previous.eneba.environment !== demoScope.environment || !previous.eneba.imported) {
        throw new Error("Unexpected origin");
      }
      if (persist) {
        const { ProductModel } = await import("@/src/models/product");
        const updated = await ProductModel.updateOne({
          _id: previous._id, updatedAt: previous.updatedAt,
          "eneba.environment": demoScope.environment, "eneba.accountRef": demoScope.accountRef,
          "eneba.imported": true, "eneba.syncEnabled": false,
          "eneba.auctionId": previous.eneba.auctionId, "eneba.productId": previous.eneba.productId,
        }, { $set: {
          "eneba.slug": metadata.slug,
          "eneba.referenceCents": metadata.referenceCents,
          "eneba.commercialStatus": metadata.commercialStatus,
        } }, { runValidators: true });
        if (!updated.matchedCount) throw new Error("Concurrent change");
      }
      Object.assign(previous.eneba, metadata);
    },
  };
}
