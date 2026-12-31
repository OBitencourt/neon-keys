import "server-only";
import type { Db, ObjectId } from "mongodb";
import { z } from "zod";
import { callbacksEnabled, productionCallbackUrl, productionSeller } from "./account";
import { enebaGraphQL } from "./client";
import { readListing, type SellerLink } from "./stock";
import { registerEnebaCallback } from "./registerCallback";

const types = ["DECLARED_STOCK_RESERVATION", "DECLARED_STOCK_PROVISION", "DECLARED_STOCK_CANCELLATION"] as const;

async function callbacks(url = productionCallbackUrl(), register = false) {
  if (!callbacksEnabled()) throw new Error("Missing callback configuration");
  const { P_apiCallbacks: existing } = await enebaGraphQL<{
    P_apiCallbacks: { type: string; url: string }[];
  }>("query Callbacks { P_apiCallbacks { type url } }");
  if (!Array.isArray(existing)) throw new Error("Invalid callback list");
  for (const type of types) {
    const matches = existing.filter(c => c.type === type);
    if (matches.length > 1 || (matches.length && matches[0].url !== url)) throw new Error("Callback conflict");
    if (!matches.length && !register) throw new Error("Missing callback");
  }
  if (register) {
    for (const type of types) {
      if (!existing.some(c => c.type === type)) await registerEnebaCallback(type, url);
    }
    await callbacks(url);
  }
}

// O endereço temporário é fornecido pelo operador e nunca substitui a origem comercial.
export async function registerSandboxCallbacks(origin: string) {
  if (process.env.VERCEL || process.env.VERCEL_ENV || process.env.CI ||
      process.env.ENEBA_ENV !== "sandbox" || !process.env.ENEBA_AUTH_ID ||
      process.env.ENEBA_AUTH_ID === "local-only" || !process.env.ENEBA_AUTH_SECRET ||
      process.env.ENEBA_STOCK_SYNC_ENABLED !== "false" ||
      !/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(origin)) {
    throw new Error("Sandbox registration disabled");
  }
  await callbacks(origin + "/api/eneba/declared-stock", true);
  return { verifiedCallbacks: types.length };
}

export async function configureAccount(operation: "register" | "enable") {
  productionSeller();
  if (process.env.VERCEL || process.env.CI || process.env.MONGODB_URI ||
      process.env.ENEBA_PROD_OPERATION !== operation) throw new Error("Account operation disabled");
  await callbacks(productionCallbackUrl(), operation === "register");
  if (operation === "register") return { verifiedCallbacks: types.length };
  const { P_enableDeclaredStock: result } = await enebaGraphQL<{
    P_enableDeclaredStock: { success: boolean; failureReason: string | null };
  }>("mutation EnableDeclaredStock { P_enableDeclaredStock { success failureReason } }");
  if (result?.success !== true) {
    const reason = result?.failureReason;
    throw new Error("Activation refused" + (reason && /^[A-Z_]{1,60}$/.test(reason) ? " " + reason : ""));
  }
  return { enabled: true };
}

type Operation = "inspect" | "zero" | "rollback" | "reconcile" | "link";

// Também verificar chaves retidas sem uma reserva coerente. Nunca ler o valor das chaves.
export async function hasLocalReservations(db: Db, productId: ObjectId) {
  const filter = { productId, status: "reserved" };
  const options = { projection: { _id: 1 } };
  return Boolean(await db.collection("inventoryreservations").findOne(filter, options) ||
    await db.collection("productkeys").findOne(filter, options));
}

// As operações iniciais são locais e manuais. A fila nunca converte um anúncio convencional.
export async function manageDeclaration(operation: Operation, auctionId: string) {
  const seller = productionSeller();
  if (process.env.VERCEL || !z.uuid().safeParse(auctionId).success ||
      (operation !== "inspect" && (process.env.ENEBA_PROD_OPERATION !== operation ||
        process.env.ENEBA_PROD_AUCTION_ID !== auctionId))) throw new Error("Listing operation disabled");
  // O registo de callbacks não deve carregar o cliente MongoDB.
  const { getDb } = await import("@/src/lib/mongodb");
  const { writeDeclaration } = await import("./stockQueue");
  const db = await getDb();
  if (db.databaseName !== seller.database) throw new Error("Unexpected inventory database");
  const products = db.collection("products");
  const scope = { "eneba.environment": seller.environment, "eneba.accountRef": seller.accountRef,
    "eneba.auctionId": auctionId };
  const [product, duplicate] = await products.find(scope).limit(2).toArray();
  if (!product || duplicate || product.type !== "Game" || product.source !== "manual" ||
      !product.eneba.imported || !z.uuid().safeParse(product.eneba.productId).success) {
    throw new Error("Expected one imported game");
  }
  const link: SellerLink = product.eneba;
  if (await products.countDocuments({ "eneba.productId": link.productId, "eneba.environment": seller.environment,
    "eneba.accountRef": seller.accountRef }) !== 1) throw new Error("Ambiguous seller product");
  const remote = await readListing(link, true);
  const reserved = () => hasLocalReservations(db, product._id);
  if (await reserved()) throw new Error("Pending local reservations");
  if (operation === "inspect") return { name: remote.product.name, declaredStock: remote.declaredStock,
    onHold: remote.onHold, onHand: remote.onHand, localReservations: 0, approved: !!product.eneba.commercialApproved };
  if (product.status !== "inactive" || !product.eneba.commercialApproved || product.eneba.syncEnabled ||
      product.eneba.stockSync?.lock) throw new Error("Pilot requires an approved inactive draft without sync");
  const filter = { ...scope, _id: product._id, status: "inactive", updatedAt: product.updatedAt,
    "eneba.imported": true, "eneba.commercialApproved": true, "eneba.syncEnabled": false,
    "eneba.productId": link.productId, "eneba.status": product.eneba.status };
  const durable = { writeConcern: { w: "majority" as const } };
  const intent = product.eneba.declarationIntent;
  if (operation === "link") {
    if (intent || product.eneba.status !== "published" || remote.declaredStock !== 0) throw new Error("Verify zero first");
    await callbacks();
    const saved = await products.updateOne(filter, { $set: { "eneba.syncEnabled": true,
      "eneba.stockSync.pending": true, "eneba.stockSync.nextAt": new Date(), updatedAt: new Date() },
      $inc: { "eneba.stockSync.revision": 1 } }, durable);
    if (!saved.matchedCount) throw new Error("Concurrent change");
    return { linked: true, active: false };
  }
  const action = operation === "reconcile" ? intent : operation;
  if (action !== "zero" && action !== "rollback") throw new Error("No intent to reconcile");
  const target = action === "zero" ? 0 : null;
  let error: unknown;
  if (operation !== "reconcile") {
    if (intent || remote.declaredStock !== (action === "zero" ? null : 0) ||
        product.eneba.status !== (action === "zero" ? "unpublished" : "published")) {
      throw new Error("Unexpected declaration state");
    }
    if (action === "zero") await callbacks();
    // Gravar a intenção antes do pedido. Timeout ou crash exige releitura, sem reenvio automático.
    const claimed = await products.updateOne({ ...filter, "eneba.declarationIntent": { $exists: false } },
      { $set: { "eneba.declarationIntent": action, updatedAt: new Date() } }, durable);
    if (!claimed.matchedCount) throw new Error("Concurrent change");
    const latest = await readListing(link, true);
    if (latest.declaredStock !== remote.declaredStock || await reserved()) throw new Error("Changed before declaration");
    try { await writeDeclaration(auctionId, target); } catch (e) { error = e; }
  }
  const observed = await readListing(link, true);
  if (observed.declaredStock !== target) throw error ?? new Error("Declaration unconfirmed");
  const saved = await products.updateOne({ ...scope, _id: product._id, status: "inactive",
    "eneba.syncEnabled": false, "eneba.declarationIntent": action, "eneba.productId": link.productId },
  { $set: { "eneba.status": action === "zero" ? "published" : "unpublished",
    "eneba.lastSyncedAt": new Date(), updatedAt: new Date() }, $unset: { "eneba.declarationIntent": "" } }, durable);
  if (!saved.matchedCount) throw new Error("Reconciliation required");
  return { verified: true, declaredStock: target, syncEnabled: false };
}
