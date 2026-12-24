import "server-only";

import { Types, type ClientSession, type HydratedDocument } from "mongoose";

import { connectDB } from "@/src/lib/mongodb";
import { ProductKeyModel } from "@/src/models/productKey";
import { InventoryReservationModel } from "@/src/models/inventoryReservation";
import { ProductModel } from "@/src/models/product";
import { markStockChanged } from "./stockChange";
import { decryptKey } from "./encryption";

export type ReservationSource = "neonkeys" | "eneba";
export type ReservationStatus = "reserved" | "delivered" | "released";
type ReleaseReason = "expired" | "cancelled";

interface ReservationIdentity {
  source: ReservationSource;
  referenceId: string;
}

interface ReserveKeysInput extends ReservationIdentity {
  productId: string;
  quantity: number;
  expiresAt: Date;
}

interface ReservationResult {
  reservationId: string;
  keyIds: string[];
  status: ReservationStatus;
  releaseReason?: ReleaseReason;
}

type Reservation = HydratedDocument<ReservationIdentity & {
  productId: Types.ObjectId;
  paymentOrderId?: Types.ObjectId;
  enebaGroup?: string;
  quantity: number;
  keyIds: Types.ObjectId[];
  status: ReservationStatus;
  expiresAt?: Date;
  releasedAt?: Date;
  deliveredAt?: Date;
  releaseReason?: ReleaseReason;
}>;

export class ReservationExpiredError extends Error {
  constructor() {
    super("Reservation expired");
  }
}

export class OutOfStockError extends Error {
  constructor(public productId: string) {
    super("Out of stock");
  }
}

function identity({ source, referenceId }: ReservationIdentity) {
  if (
    (source !== "neonkeys" && source !== "eneba") ||
    typeof referenceId !== "string" ||
    !referenceId.trim() || referenceId.length > 256
  ) {
    throw new Error("Invalid reservation reference");
  }
  return { source, referenceId: referenceId.trim() };
}

function toResult(reservation: Reservation): ReservationResult {
  return {
    reservationId: reservation._id.toString(),
    keyIds: reservation.keyIds.map(String),
    status: reservation.status,
    ...(reservation.releaseReason && { releaseReason: reservation.releaseReason }),
  };
}

export async function inventoryTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  const session: ClientSession = await ProductKeyModel.startSession();
  try {
    // O driver pode repetir o callback. Apenas o resultado confirmado sai daqui.
    return await session.withTransaction(work, {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
    });
  } finally {
    await session.endSession();
  }
}

function ownedKeys(reservation: Reservation) {
  if (!reservation.keyIds.length || reservation.keyIds.length !== reservation.quantity) {
    throw new Error("Reservation inventory mismatch");
  }

  return {
    productId: reservation.productId,
    reservationSource: reservation.source,
    $or: reservation.keyIds.map((_id, index) => ({
      _id,
      reservationItemId: `${reservation._id}:${index}`,
    })),
  };
}

// A reserva e todas as unidades mudam na mesma transação ou nenhuma muda.
async function finish(
  reservation: Reservation,
  action: "delivered" | ReleaseReason,
  now: Date,
  session: ClientSession,
) {
  const update = action === "delivered"
    ? { $set: { status: "delivered", deliveredAt: now, reservationExpiresAt: null } }
    : {
        $set: { status: "available", reservedAt: null, reservationExpiresAt: null },
        $unset: { reservationItemId: "", reservationSource: "" },
      };

  const updated = await ProductKeyModel.updateMany(
    { ...ownedKeys(reservation), status: "reserved", deliveredAt: null },
    update,
    { session },
  );
  if (updated.matchedCount !== reservation.quantity) {
    throw new Error("Reservation inventory mismatch");
  }

  if (action === "delivered") {
    reservation.status = "delivered";
    reservation.deliveredAt = now;
  } else {
    reservation.status = "released";
    reservation.releaseReason = action;
    reservation.releasedAt = now;
  }
  await reservation.save({ session });
  await markStockChanged(reservation.productId, session);
}

async function settle(
  reservation: Reservation,
  operation: "replay" | "deliver" | "cancel",
  session: ClientSession,
) {
  if (reservation.enebaGroup) throw new Error("Eneba order required");
  if (reservation.paymentOrderId) throw new Error("Payment reconciliation required");
  if (reservation.status !== "reserved") return;

  const now = new Date();
  if (!reservation.expiresAt) throw new Error("Missing reservation expiration");
  if (reservation.expiresAt <= now) {
    await finish(reservation, "expired", now, session);
  } else if (operation !== "replay") {
    await finish(reservation, operation === "deliver" ? "delivered" : "cancelled", now, session);
  }
}

async function allocateKeys(
  filter: ReservationIdentity,
  productObjectId: Types.ObjectId,
  quantity: number,
  expiresAt: Date,
  session: ClientSession,
  payment?: { _id: Types.ObjectId; paymentOrderId: Types.ObjectId },
  enebaGroup?: string,
) {
  // Versões anteriores na base partilhada procuram apenas expiresAt.
  // Nunca publicar um prazo de libertação local para stock ligado à Stripe.
  const lifetime = payment ?? { expiresAt };
  const [reservation] = await InventoryReservationModel.create(
    [{ ...filter, ...lifetime, enebaGroup, productId: productObjectId, quantity, keyIds: [], status: "reserved" }],
    { session },
  );

  const keyIds: Types.ObjectId[] = [];
  for (let index = 0; index < quantity; index++) {
    const key = await ProductKeyModel.findOneAndUpdate(
      { productId: productObjectId, status: "available", deliveredAt: null, reservationItemId: null },
      {
        $set: {
          status: "reserved",
          reservationItemId: `${reservation._id}:${index}`,
          reservationSource: filter.source,
          reservedAt: new Date(),
          reservationExpiresAt: payment ? null : expiresAt,
        },
      },
      { returnDocument: "after", sort: { createdAt: 1, _id: 1 }, session },
    );
    if (!key) throw new OutOfStockError(productObjectId.toString());
    keyIds.push(key._id);
  }

  reservation.keyIds = keyIds;
  await reservation.save({ session });
  await markStockChanged(productObjectId, session);
  if (expiresAt.getTime() <= Date.now()) throw new ReservationExpiredError();
  return toResult(reservation);
}

export interface EnebaLine {
  productId: Types.ObjectId;
  auctionId: string;
  quantity: number;
  amount: number;
}

export async function reserveEnebaLine(session: ClientSession, group: string, line: EnebaLine, deadline: Date) {
  return allocateKeys({ source: "eneba", referenceId: group + ":" + line.auctionId },
    line.productId, line.quantity, deadline, session, undefined, group);
}

// O lote inteiro é validado antes de decidir entre entrega e expiração.
export async function settleEneba(session: ClientSession, group: string, lines: EnebaLine[],
  operation: "RESERVE" | "PROVIDE" | "CANCEL" | "EXPIRE") {
  const reservations: Reservation[] = [];
  for (const line of lines) {
    const item = await InventoryReservationModel.findOne({
      source: "eneba", enebaGroup: group, referenceId: group + ":" + line.auctionId,
      productId: line.productId, quantity: line.quantity,
    }).session(session);
    if (!item || item.paymentOrderId || !item.expiresAt) throw new Error("Missing Eneba line");
    reservations.push(item);
  }
  const status = reservations[0]?.status;
  if (!status || reservations.some(r => r.status !== status)) throw new Error("Incomplete Eneba order");
  if (status !== "reserved") return status;
  const now = new Date();
  const expired = reservations.some(r => r.expiresAt! <= now);
  if (!expired && (operation === "RESERVE" || operation === "EXPIRE")) return status;
  const action = expired ? "expired" : operation === "PROVIDE" ? "delivered" : "cancelled";
  for (const r of reservations) await finish(r, action, now, session);
  return action === "delivered" ? "delivered" : "released";
}

export async function readEnebaKeys(group: string, line: EnebaLine) {
  const reservation = await InventoryReservationModel.findOne({
    source: "eneba", enebaGroup: group, referenceId: group + ":" + line.auctionId,
    productId: line.productId, quantity: line.quantity, status: "delivered",
  }).session(null);
  if (!reservation || reservation.paymentOrderId) throw new Error("Missing Eneba delivery");
  return readDeliveredKeys(reservation);
}

export interface CheckoutLine {
  productId: Types.ObjectId;
  quantity: number;
  reservationId: Types.ObjectId;
  reservationReference: string;
}

// A encomenda e todas as linhas partilham a transação do chamador.
export async function reserveCheckoutLine(
  session: ClientSession,
  orderId: Types.ObjectId,
  line: CheckoutLine,
  expiresAt: Date,
) {
  return allocateKeys(
    { source: "neonkeys", referenceId: line.reservationReference },
    line.productId, line.quantity, expiresAt, session,
    { _id: line.reservationId, paymentOrderId: orderId },
  );
}

function checkoutReservation(orderId: Types.ObjectId, line: CheckoutLine) {
  if (!line.reservationId || !line.productId ||
      line.reservationReference !== `${orderId}:${line.productId}`) {
    throw new Error("Invalid checkout reference");
  }
  return {
    _id: line.reservationId, paymentOrderId: orderId, source: "neonkeys",
    referenceId: line.reservationReference, productId: line.productId, quantity: line.quantity,
  };
}

// A transação da encomenda deve abranger todas as linhas.
export async function finishCheckout(
  session: ClientSession,
  orderId: Types.ObjectId,
  lines: CheckoutLine[],
  action: "cancelled" | "delivered",
) {
  if (!lines.length) throw new Error("Empty checkout");
  for (const line of lines) {
    const reservation = await InventoryReservationModel.findOne({
      ...checkoutReservation(orderId, line), status: "reserved",
    }).session(session);
    if (!reservation) throw new Error("Checkout reservation mismatch");
    await finish(reservation, action, new Date(), session);
  }
}

// Apenas após validar a propriedade e os estados da encomenda no servidor.
export async function readCheckoutKeys(orderId: Types.ObjectId, line: CheckoutLine) {
  const reservation = await InventoryReservationModel.findOne({
    ...checkoutReservation(orderId, line), status: "delivered",
  }).session(null);
  if (!reservation) throw new Error("Delivered reservation not found");
  return readDeliveredKeys(reservation);
}

export async function reserveKeys(input: ReserveKeysInput): Promise<ReservationResult> {
  const filter = identity(input);
  const { productId, quantity, expiresAt } = input;
  if (!Types.ObjectId.isValid(productId)) throw new Error("Invalid product ID");
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error("Invalid quantity");
  if (!(expiresAt instanceof Date) || !Number.isFinite(expiresAt.getTime())) {
    throw new Error("Invalid expiration date");
  }

  const productObjectId = new Types.ObjectId(productId);
  await connectDB();
  // A primeira escrita deve aguardar a criação do índice único pelo Mongoose.
  await InventoryReservationModel.init();

  async function replay(existing: Reservation, session: ClientSession) {
    if (!existing.productId.equals(productObjectId) || existing.quantity !== quantity) {
      throw new Error("Reservation reference conflict");
    }
    await settle(existing, "replay", session);
    return toResult(existing);
  }

  async function allocate(session: ClientSession) {
    const existing = await InventoryReservationModel.findOne(filter).session(session);
    if (existing) return replay(existing, session);

    if (expiresAt.getTime() <= Date.now()) {
      throw new Error("Reservation expiration is in the past");
    }
    const product = await ProductModel.exists({
      _id: productObjectId,
      source: "manual",
      status: "active",
    }).session(session);
    if (!product) throw new Error("Product is not available");

    return allocateKeys(filter, productObjectId, quantity, expiresAt, session);
  }

  async function attempt() {
    try {
      return await inventoryTransaction(allocate);
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === 11000)) {
        throw error;
      }
      // A transação que perdeu a corrida já terminou. Revalidar também o prazo.
      return inventoryTransaction(async (session) => {
        const existing = await InventoryReservationModel.findOne(filter).session(session);
        if (!existing) throw error;
        return replay(existing, session);
      });
    }
  }

  try {
    return await attempt();
  } catch (error) {
    if (!(error instanceof OutOfStockError)) throw error;
    // Recuperar fora da tentativa abortada para não desfazer a libertação
    // se o stock continuar insuficiente. No máximo uma nova tentativa.
    await recoverExpiredReservations({ productId });
    return attempt();
  }
}

export async function deliverKeys(input: ReservationIdentity) {
  const filter = identity(input);
  await connectDB();
  const reservation = await inventoryTransaction(async (session) => {
    const current: Reservation | null =
      await InventoryReservationModel.findOne(filter).session(session);
    if (!current) throw new Error("Reservation not found");
    await settle(current, "deliver", session);
    return current;
  });

  // Lançar o erro só depois do commit para não anular a libertação.
  if (reservation.releaseReason === "expired") throw new ReservationExpiredError();
  if (reservation.status !== "delivered") throw new Error("Reservation already released");

  return { status: "delivered" as const, keys: await readDeliveredKeys(reservation) };
}

async function readDeliveredKeys(reservation: Reservation) {
  const keys = await ProductKeyModel.find({
    ...ownedKeys(reservation),
    status: "delivered",
  }).select("+encryptedKey");
  if (keys.length !== reservation.quantity) throw new Error("Delivered keys not found");

  const encryptedById = new Map(
    keys.map((key) => [key._id.toString(), key.encryptedKey as string]),
  );
  return reservation.keyIds.map((id) => {
    const encrypted = encryptedById.get(id.toString());
    if (!encrypted) throw new Error("Delivered key not found");
    return decryptKey(encrypted);
  });
}

export async function releaseKeys(input: ReservationIdentity) {
  const filter = identity(input);
  await connectDB();
  return inventoryTransaction(async (session) => {
    const reservation = await InventoryReservationModel.findOne(filter).session(session);
    if (!reservation) throw new Error("Reservation not found");
    if (reservation.status === "delivered") {
      throw new Error("Delivered keys cannot be released");
    }
    await settle(reservation, "cancel", session);
    return { status: "released" as const };
  });
}

// Um lote limitado por chamada. A lista é apenas de candidatos, nunca uma
// autorização para alterar chaves sem reler a reserva na transação.
export async function recoverExpiredReservations({
  productId,
  limit = 25,
}: { productId?: string; limit?: number } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Invalid recovery batch size");
  }
  if (productId === undefined && process.env.VERCEL_ENV !== "production") {
    throw new Error("Recovery outside production requires a product ID");
  }
  if (productId !== undefined && !Types.ObjectId.isValid(productId)) {
    throw new Error("Invalid product ID");
  }
  const db = await connectDB();
  const filter = {
    ...(productId && { productId: new Types.ObjectId(productId) }),
    status: "reserved",
    paymentOrderId: { $exists: false },
    expiresAt: { $lte: new Date() },
  };
  const candidates = await InventoryReservationModel.find(filter)
    .sort({ expiresAt: 1, _id: 1 })
    .limit(limit)
    .select("_id")
    .lean();

  let released = 0;
  let failed = 0;
  for (const { _id } of candidates) {
    try {
      const changed = await inventoryTransaction(async (session) => {
        const reservation = await InventoryReservationModel.findOne({ ...filter, _id }).session(session);
        if (!reservation) return false;
        if (reservation.enebaGroup) {
          const order = await db.collection<{ _id: string; lines: EnebaLine[] }>("enebaorders")
            .findOne({ _id: reservation.enebaGroup }, { session });
          if (!order?.lines?.length) throw new Error("Missing Eneba order");
          return await settleEneba(session, order._id, order.lines, "EXPIRE") === "released";
        }
        await finish(reservation, "expired", new Date(), session);
        return true;
      });
      if (changed) released++;
    } catch {
      // Uma inconsistência não deve impedir a recuperação das outras reservas.
      failed++;
    }
  }
  return { scanned: candidates.length, released, failed };
}
