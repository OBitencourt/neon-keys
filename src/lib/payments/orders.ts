import "server-only";

import { Types, type ClientSession } from "mongoose";
import { z } from "zod";
import { OrderModel } from "@/src/models/order";
import { ProductModel } from "@/src/models/product";
import { InventoryReservationModel } from "@/src/models/inventoryReservation";
import {
  type CheckoutLine,
  inventoryTransaction,
  reserveCheckoutLine,
  OutOfStockError,
  recoverExpiredReservations,
} from "@/src/lib/inventory/reservations";

const cartLine = z.strictObject({
  productId: z.string().regex(/^[\da-f]{24}$/i).toLowerCase(),
  quantity: z.number().int().min(1).max(10),
});
const attemptId = z.string().uuid().toLowerCase();
export const checkoutRequest = z.union([
  z.strictObject({
    action: z.literal("start").default("start"),
    attemptId,
    items: z.array(cartLine).min(1).max(20)
      .refine((lines) => new Set(lines.map((line) => line.productId)).size === lines.length)
      .transform((lines) => lines.sort((a, b) => a.productId.localeCompare(b.productId))),
  }),
  z.strictObject({ action: z.enum(["status", "cancel"]), attemptId }),
]);

export type CheckoutRequest = z.infer<typeof checkoutRequest>;
export type Buyer = { id: string; email: string };
export type CheckoutOrder = {
  _id: Types.ObjectId;
  userId: string;
  attemptId: string;
  items: (CheckoutLine & { name: string; unitSalePrice: number })[];
  total: number;
  currency: string;
  checkoutExpiresAt: Date;
  createdAt: Date;
  stripePaymentIntentId?: string;
  stripeStatus: string;
  paymentStatus: string;
  fulfillmentStatus: string;
};

export class CheckoutError extends Error {
  constructor(public status: number, message: string, public noOrder = false) {
    super(message);
  }
}

type Cart = z.infer<typeof cartLine>[];
type CatalogGame = {
  _id: Types.ObjectId;
  name: string;
  platform: string;
  image?: string;
  salePrice: number;
};

function cents(price: number) {
  const amount = Math.round(price * 100);
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount / 100 !== price) {
    throw new CheckoutError(409, "Invalid catalog price. Please contact support.", true);
  }
  return amount;
}

async function createOrder(buyer: Buyer, attemptId: string, cart: Cart, session: ClientSession) {
  const products: CatalogGame[] = await ProductModel.find({
    _id: { $in: cart.map((line) => line.productId) },
    status: "active", type: "Game", source: "manual",
    $or: [{ "eneba.imported": { $ne: true } }, { "eneba.commercialApproved": true }],
  }).select("name platform image salePrice").session(session).lean();
  const orderId = new Types.ObjectId();
  const items = cart.map(({ productId, quantity }) => {
    const product = products.find((entry) => entry._id.toString() === productId);
    if (!product) throw new CheckoutError(409, "An item is unavailable. Please review your cart.", true);
    return {
      productId: product._id, name: product.name, platform: product.platform, image: product.image,
      quantity, unitSalePrice: cents(product.salePrice),
      reservationId: new Types.ObjectId(),
      reservationReference: `${orderId}:${productId}`,
    };
  });

  const total = items.reduce((sum, line) => sum + line.quantity * line.unitSalePrice, 0);
  if (!Number.isSafeInteger(total) || total < 50 || total > 99_999_999) {
    throw new CheckoutError(422, "Cart total is outside the supported payment range.", true);
  }

  const checkoutExpiresAt = new Date(Date.now() + 30 * 60_000);
  const [order] = await OrderModel.create([{
    _id: orderId, userId: buyer.id, email: buyer.email, attemptId, items,
    currency: "EUR", subtotal: total, total, checkoutExpiresAt,
    paymentStatus: "pending", fulfillmentStatus: "pending", stripeStatus: "creating",
  }], { session });

  // Transações MongoDB não suportam Promise.all na mesma sessão.
  for (const item of items) {
    await reserveCheckoutLine(session, orderId, item, checkoutExpiresAt);
  }
  return order.toObject() as CheckoutOrder;
}

function checkCart(order: CheckoutOrder, cart: Cart) {
  if (order.items.length !== cart.length || order.items.some((line, i) =>
    line.productId.toString() !== cart[i].productId || line.quantity !== cart[i].quantity
  )) {
    throw new CheckoutError(409, "This checkout attempt belongs to a different cart.");
  }
  return order;
}

export async function getOrder(
  buyer: Buyer,
  request: CheckoutRequest,
  reconcileShortage: (productId: string) => Promise<void>,
): Promise<CheckoutOrder> {
  const filter = { userId: buyer.id, attemptId: request.attemptId };
  const existing: CheckoutOrder | null = await OrderModel.findOne(filter).lean();
  if (request.action !== "start") {
    if (!existing) throw new CheckoutError(404, "Checkout not found.", true);
    return existing;
  }
  const cart = request.items;
  if (existing) return checkCart(existing, cart);

  await Promise.all([OrderModel.init(), InventoryReservationModel.init()]);
  const create = () => inventoryTransaction((session) =>
    createOrder(buyer, request.attemptId, cart, session));
  const recovered = new Set<string>();
  while (true) {
    try {
      return await create();
    } catch (error) {
      if (error instanceof OutOfStockError) {
        // Após o rollback, no máximo uma recuperação por produto do carrinho.
        if (recovered.has(error.productId) || recovered.size >= cart.length) {
          throw new CheckoutError(409, "Not enough stock. Please review your cart.", true);
        }
        recovered.add(error.productId);
        await recoverExpiredReservations({ productId: error.productId });
        await reconcileShortage(error.productId);
        continue;
      }
      if (error && typeof error === "object" && "code" in error && error.code === 11000) {
        const winner: CheckoutOrder | null = await OrderModel.findOne(filter).lean();
        if (winner) return checkCart(winner, cart);
        throw new CheckoutError(409, "Checkout reference unavailable.");
      }
      throw error;
    }
  }
}
