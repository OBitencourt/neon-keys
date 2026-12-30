import "server-only";
import { z } from "zod";
import type { ClientSession } from "mongoose";
import { connectDB } from "@/src/lib/mongodb";
import { productionSeller } from "./account";
import { ProductModel } from "@/src/models/product";
import { ProductKeyModel } from "@/src/models/productKey";
import { InventoryReservationModel } from "@/src/models/inventoryReservation";
import {
  inventoryTransaction, reserveEnebaLine, settleEneba, readEnebaKeys, type EnebaLine,
  recoverExpiredReservations, OutOfStockError,
} from "@/src/lib/inventory/reservations";

const base = z.object({
  orderId: z.uuid(),
  originalOrderId: z.uuid().nullish(),
});
const auction = z.object({
  auctionId: z.uuid().toLowerCase(),
  keyCount: z.number().int().positive(),
  price: z.object({ amount: z.number().int().positive(), currency: z.literal("EUR") }),
});
export const callbackSchema = z.discriminatedUnion("action", [
  base.extend({ action: z.literal("RESERVE"), auctions: z.array(auction).min(1) }),
  base.extend({ action: z.literal("PROVIDE") }),
  base.extend({ action: z.literal("CANCEL") }),
]).refine(body => body.action !== "RESERVE" ||
  new Set(body.auctions.map(a => a.auctionId)).size === body.auctions.length);

type Callback = z.infer<typeof callbackSchema>;
type Entry = { _id: string; root: string; lines?: EnebaLine[]; closed?: boolean };

export function reservationDeadline(now: Date) {
  const end = new Date(now);
  for (let weekdays = 0; weekdays < 3;) {
    end.setUTCDate(end.getUTCDate() + 1);
    if (![0, 6].includes(end.getUTCDay())) weekdays++;
  }
  return end;
}

async function matchLines(auctions: z.infer<typeof auction>[], account: string, session: ClientSession,
  recovered: Set<string>, environment: "production" | "sandbox") {
  const lines: EnebaLine[] = [];
  for (const item of auctions) {
    const matches = await ProductModel.find({
      source: "manual", type: "Game", "eneba.environment": environment, "eneba.accountRef": account,
      "eneba.auctionId": item.auctionId,
    }).select("_id status salePrice eneba.status eneba.syncEnabled eneba.imported eneba.commercialApproved eneba.referenceCents").session(session).lean();
    const [p] = matches;
    if (matches.length !== 1 || p.status !== "active" || !p.eneba?.syncEnabled ||
        p.eneba.status !== "published") return [];
    if (environment === "production") {
      if (!p.eneba.imported || !p.eneba.commercialApproved || !Number.isSafeInteger(p.eneba.referenceCents) ||
          p.eneba.referenceCents <= 0 || item.price.amount < p.eneba.referenceCents) return [];
    } else if (p.eneba.imported || p.salePrice !== item.price.amount / 100) return [];
    const count = await ProductKeyModel.countDocuments({
      productId: p._id, status: "available", deliveredAt: null, reservationItemId: null,
    }).session(session);
    if (count < item.keyCount) {
      if (!recovered.has(String(p._id))) throw new OutOfStockError(String(p._id));
      return [];
    }
    lines.push({ productId: p._id, auctionId: item.auctionId, quantity: item.keyCount, amount: item.price.amount });
  }
  return lines;
}

// O índice _id nativo serializa o pedido inicial e cada alias. Só guardar
// identificadores, linhas e preço confirmado. As chaves ficam em ProductKey.
export async function processCallback(body: Callback, account: string, environment: "production" | "sandbox" = "sandbox") {
  const seller = environment === "production" ? productionSeller() : null;
  if (seller ? seller.accountRef !== account || process.env.ENEBA_CALLBACKS_ENABLED !== "true"
    : process.env.VERCEL_ENV === "production" || process.env.ENEBA_ENV === "production") {
    throw new Error("Invalid callback scope");
  }
  const db = await connectDB();
  if (seller && db.databaseName !== seller.database) throw new Error("Invalid callback database");
  await InventoryReservationModel.init();
  const entries = db.collection<Entry>("enebaorders");
  const prefix = environment + ":" + account + ":";
  const current = prefix + body.orderId.toLowerCase();
  const original = body.originalOrderId ? prefix + body.originalOrderId.toLowerCase() : undefined;
  const items = body.action === "RESERVE"
    ? [...body.auctions].sort((a, b) => a.auctionId.localeCompare(b.auctionId)) : [];

  const recovered = new Set<string>();
  async function run(session: ClientSession) {
    const alias = await entries.findOne({ _id: current }, { session });
    const root = original ?? alias?.root ?? current;
    if (alias && alias.root !== root) throw new Error("Conflicting Eneba reference");
    const order = root === current ? alias : await entries.findOne({ _id: root }, { session });
    if (order && order.root !== root) throw new Error("Invalid original order");

    if (!order) {
      if (body.action === "PROVIDE") throw new Error("Reservation not yet available");
      // Não duplicar reservas anteriores à introdução do registo por encomenda.
      const legacy = await InventoryReservationModel.findOne({
        source: "eneba", referenceId: { $in: [body.orderId, body.originalOrderId ?? body.orderId] },
      }).session(session);
      if (legacy) throw new Error("Legacy reservation requires reconciliation");
      const lines = body.action === "RESERVE" ? await matchLines(items, account, session, recovered, environment) : [];
      await entries.insertOne({ _id: root, root, lines, closed: !lines.length }, { session });
      if (current !== root) await entries.insertOne({ _id: current, root }, { session });
      const deadline = reservationDeadline(new Date());
      for (const line of lines) await reserveEnebaLine(session, root, line, deadline);
      return { root, lines, success: lines.length > 0 };
    }

    const lines = order.lines ?? [];
    if (!order.closed && body.action === "RESERVE" && (items.length !== lines.length ||
        items.some((a, i) => a.auctionId !== lines[i].auctionId || a.keyCount !== lines[i].quantity ||
          a.price.amount !== lines[i].amount))) return { root, lines, success: false };
    if (!alias) await entries.insertOne({ _id: current, root }, { session });
    if (order.closed) return { root, lines, success: false };
    const status = await settleEneba(session, root, lines, body.action);
    if (body.action === "CANCEL" || status === "released") {
      await entries.updateOne({ _id: root }, { $set: { closed: true } }, { session });
    }
    return { root, lines, success: status !== "released" };
  }

  async function attempt(): Promise<Awaited<ReturnType<typeof run>>> {
    try {
      return await inventoryTransaction(run);
    } catch (error) {
      if (error instanceof OutOfStockError && !recovered.has(error.productId) && recovered.size < items.length) {
        // A tentativa foi revertida. Recuperar apenas o produto em falta e repetir o lote.
        recovered.add(error.productId);
        await recoverExpiredReservations({ productId: error.productId });
        return attempt();
      }
      if (error && typeof error === "object" && "code" in error && error.code === 11000) {
        return inventoryTransaction(run);
      }
      throw error;
    }
  }
  const result = await attempt();
  const reply = { action: body.action, orderId: body.orderId, success: result.success };
  if (body.action !== "PROVIDE") return reply;
  if (!result.success) throw new Error("Unavailable provision");

  // Apenas depois do commit. Uma falha de leitura permite repetir a mesma entrega.
  const auctions = [];
  for (const line of result.lines) {
    const keys = await readEnebaKeys(result.root, line);
    auctions.push({ auctionId: line.auctionId, keys: keys.map(value => ({ type: "TEXT", value })) });
  }
  return { ...reply, auctions };
}
