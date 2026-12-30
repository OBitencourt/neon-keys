import "server-only";
import type { ClientSession, Types } from "mongoose";
import { ProductModel } from "@/src/models/product";

// Uma entrada por produto, na mesma escrita/transação que altera o inventário.
// Não retirar a concessão de um processador que ainda esteja em execução.
export async function markStockChanged(productId: Types.ObjectId | string, session: ClientSession) {
  await ProductModel.updateOne({
    _id: productId, source: "manual", "eneba.syncEnabled": true,
    $or: [
      { "eneba.environment": "sandbox", "eneba.imported": { $ne: true } },
      { "eneba.environment": "production", "eneba.imported": true, "eneba.status": "published" },
    ],
    "eneba.accountRef": { $type: "string" },
  }, {
    $inc: { "eneba.stockSync.revision": 1 },
    $set: { "eneba.stockSync.pending": true, "eneba.stockSync.nextAt": new Date() },
  }, { session, timestamps: false });
}
