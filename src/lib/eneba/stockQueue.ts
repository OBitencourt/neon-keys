import "server-only";
import { nonProductionDatabase } from "@/src/lib/databaseScope";
import { randomUUID } from "node:crypto";
import type { ObjectId } from "mongodb";
import { getDb } from "@/src/lib/mongodb";
import { accountRef, callbacksEnabled, productionSeller } from "./account";
import { sellerStock, verifyListing, type SellerLink } from "./stock";
import { enebaGraphQL } from "./client";

const UPDATE = `mutation SetStock($input: P_API_UpdateDeclaredStockInput!) {
  P_updateDeclaredStock(input: $input) { success }
}`;

export function retryDelay(failures: number) {
  return Math.min(3600, 15 * 2 ** Math.min(failures, 8)) * 1000;
}

function allowed() {
  if (process.env.ENEBA_ENV === "production") {
    return process.env.ENEBA_STOCK_SYNC_ENABLED === "true" && callbacksEnabled(process.env);
  }
  return process.env.ENEBA_ENV === "sandbox" && process.env.VERCEL_ENV !== "production" &&
    process.env.ENEBA_STOCK_SYNC_ENABLED === "true";
}

async function remoteQuantity(auctionId: string, productId: string, link: SellerLink) {
  const { auctions, next } = await sellerStock({ stockId: auctionId });
  const [auction] = auctions;
  if (next || auctions.length !== 1 || auction.id !== auctionId || auction.product.id !== productId ||
      auction.declaredStock == null || auction.blocked || auction.wholesale ||
      !["ACTIVE", "INACTIVE", "DISABLED"].includes(auction.status)) {
    throw new Error("Unconfirmed declared listing");
  }
  if (process.env.ENEBA_ENV === "production") verifyListing(auction, link);
  return auction.declaredStock;
}

export async function writeDeclaration(auctionId: string, quantity: number | null) {
  if (process.env.ENEBA_ENV === "production") {
    const operation = !process.env.VERCEL && process.env.ENEBA_PROD_OPERATION;
    const pilot = (operation === "zero" && quantity === 0) || (operation === "rollback" && quantity === null);
    if (pilot ? process.env.ENEBA_PROD_AUCTION_ID !== auctionId :
        !allowed() || quantity === null || !Number.isSafeInteger(quantity) || quantity < 0) {
      throw new Error("Declaration disabled");
    }
  } else if (!allowed() || quantity === null) throw new Error("Sandbox stock synchronization disabled");
  const result = await enebaGraphQL<{ P_updateDeclaredStock: { success: boolean } }>(
    UPDATE, { input: { statuses: [{ auctionId, declaredStock: quantity }] } },
  );
  if (result.P_updateDeclaredStock?.success !== true) throw new Error("Unconfirmed update");
}

// Uma execução trata uma projeção absoluta por anúncio. Nunca usar valores
// relativos, enviar null ou converter um anúncio convencional nesta fila.
export async function processStockQueue(limit = 5) {
  const account = process.env.ENEBA_ENV === "production" ? productionSeller(process.env).accountRef
    : accountRef("sandbox", process.env.ENEBA_AUTH_ID);
  if (!allowed() || !account) throw new Error("Stock synchronization disabled");
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) throw new Error("Invalid batch size");
  return runBatch(account, limit, {
    read: remoteQuantity,
    async write(auctionId, quantity) {
      if (!allowed()) throw new Error("Stock synchronization disabled");
      await writeDeclaration(auctionId, quantity);
    },
  });
}

type StockTransport = {
  read(auctionId: string, productId: string, link: SellerLink): Promise<number>;
  write(auctionId: string, quantity: number): Promise<void>;
};

// O ensaio só pode tratar o seu próprio InventoryTest e nunca usa o cliente Eneba.
export function processInventoryTestQueue(id: ObjectId, simulated: StockTransport) {
  if (process.env.VERCEL_ENV || process.env.ENEBA_ENV !== "sandbox" || !id) throw new Error("Local only");
  return runBatch("inventory-test-" + id.toHexString(), 1, simulated, id);
}

async function runBatch(account: string, limit: number, transport: StockTransport, testId?: ObjectId) {
  const db = await getDb();
  const seller = process.env.ENEBA_ENV === "production" ? productionSeller(process.env) : null;
  const environment = seller?.environment ?? "sandbox";
  if (db.databaseName !== (seller?.database ?? nonProductionDatabase(process.env).database) || (seller && seller.accountRef !== account)) {
    throw new Error("Unexpected inventory database");
  }
  const products = db.collection("products");
  const scope = {
    source: "manual", ...(testId ? { type: "InventoryTest", _id: testId } : { type: "Game" }),
    "eneba.environment": environment, "eneba.accountRef": account,
    "eneba.syncEnabled": true, "eneba.status": "published",
    ...(seller ? { "eneba.imported": true, "eneba.commercialApproved": true } : { "eneba.imported": { $ne: true } }),
    "eneba.auctionId": { $type: "string" }, "eneba.productId": { $type: "string" },
  };
  const totals = { scanned: 0, confirmed: 0, failed: 0, superseded: 0 };
  const durable = { writeConcern: { w: "majority" as const } };
  const start = new Date();
  for (let i = 0; i < limit; i++) {
    if (seller && Date.now() - start.getTime() > 120_000) break;
    const lock = randomUUID();
    const row = await products.findOneAndUpdate({
      ...scope,
      $and: [
        { $or: [{ "eneba.stockSync.nextAt": null }, { "eneba.stockSync.nextAt": { $lte: start } }] },
        { $or: [{ "eneba.stockSync.lockUntil": null }, { "eneba.stockSync.lockUntil": { $lte: start } }] },
      ],
    }, { $set: {
      "eneba.stockSync.lock": lock,
      "eneba.stockSync.lockUntil": new Date(Date.now() + 180_000),
    } }, { ...durable, sort: { "eneba.stockSync.nextAt": 1, _id: 1 }, returnDocument: "after",
      projection: { eneba: 1, status: 1 } });
    if (!row) break;
    totals.scanned++;
    const { auctionId, productId, stockSync } = row.eneba;
    const owner = { _id: row._id, "eneba.stockSync.lock": lock };
    const guard = { ...scope, ...owner, status: row.status,
      "eneba.auctionId": auctionId, "eneba.productId": productId,
      "eneba.stockSync.revision": stockSync.revision ?? null };
    const fresh = () => products.findOne({ ...guard, "eneba.stockSync.lockUntil": {
      $gt: new Date(Date.now() + 60_000),
    } }, { projection: { _id: 1 } });
    const unlock = { "eneba.stockSync.lock": "", "eneba.stockSync.lockUntil": "" };
    let confirmed = false;
    try {
      const owners = await products.countDocuments({
        "eneba.accountRef": account, "eneba.environment": environment, "eneba.auctionId": auctionId,
      });
      if (owners !== 1) throw new Error("Ambiguous auction");
      const observed = await transport.read(auctionId, productId, row.eneba);
      const target = row.status === "active" ? await db.collection("productkeys").countDocuments({
        productId: row._id, status: "available", deliveredAt: null, reservationItemId: null,
      }) : 0;
      if (observed !== target && await fresh()) {
        try {
          await transport.write(auctionId, target);
        } catch {
          // A resposta pode ter-se perdido. A leitura abaixo decide o resultado.
        }
        confirmed = await transport.read(auctionId, productId, row.eneba) === target;
      } else {
        confirmed = observed === target;
      }
    } catch {
      // Falhas remotas deixam trabalho pendente e não alteram o inventário.
    }
    const failures = stockSync.failures ?? 0;
    const nextAt = new Date(Date.now() + (confirmed ? 15 * 60_000 : retryDelay(failures)));
    const result = await products.updateOne({ ...guard, "eneba.stockSync.lockUntil": { $gt: new Date() } }, {
      $set: {
        "eneba.stockSync.pending": !confirmed, "eneba.stockSync.nextAt": nextAt,
        "eneba.stockSync.failures": confirmed ? 0 : failures + 1,
        ...(confirmed && { "eneba.stockSync.checkedAt": new Date() }),
      }, $unset: unlock,
    }, durable);
    if (!result.matchedCount) {
      // Uma revisão posterior ou uma nova concessão prevalece sempre.
      await products.updateOne(owner, { $set: { "eneba.stockSync.pending": true,
        "eneba.stockSync.nextAt": new Date() }, $unset: unlock }, durable);
      totals.superseded++;
    } else if (confirmed) totals.confirmed++;
    else totals.failed++;
  }
  return totals;
}
