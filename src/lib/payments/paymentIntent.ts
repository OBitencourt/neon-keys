import "server-only";

import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import type Stripe from "stripe";
import { connectDB } from "@/src/lib/mongodb";
import { OrderModel } from "@/src/models/order";
import { inventoryTransaction, finishCheckout } from "@/src/lib/inventory/reservations";
import { CheckoutError, getOrder, type Buyer, type CheckoutOrder, type CheckoutRequest } from "./orders";
import { livePayments, paymentStripe } from "./stripe";

type Action = CheckoutRequest["action"];
const busy = () => new CheckoutError(409, "Checkout is being updated. Please retry shortly.");

function verifyIntent(order: CheckoutOrder, intent: Stripe.PaymentIntent) {
  const total = order.items.reduce((sum, item) => sum + item.unitSalePrice * item.quantity, 0);
  if (
    total !== order.total || !intent.id || !Number.isSafeInteger(order.total) || order.total <= 0 ||
    (intent.status === "succeeded" && intent.amount_received !== order.total) ||
    (intent.status === "canceled" && intent.amount_received !== 0) ||
    intent.livemode !== livePayments() || intent.metadata?.orderId !== order._id.toString() ||
    intent.amount !== order.total || intent.currency !== "eur" || order.currency !== "EUR" ||
    (order.stripePaymentIntentId && order.stripePaymentIntentId !== intent.id)
  ) {
    throw new CheckoutError(409, "Payment needs review. Please contact support.");
  }
}

async function resolveIntent(stripe: Stripe, order: CheckoutOrder) {
  if (order.stripePaymentIntentId) {
    return stripe.paymentIntents.retrieve(order.stripePaymentIntentId);
  }
  if (order.paymentStatus === "paid" || order.stripeStatus === "succeeded") throw busy();
  // Uma resposta perdida pode esconder um Intent já criado. Não repetir a
  // criação depois da janela segura de retenção da chave de idempotência.
  if (Date.now() - order.createdAt.getTime() >= 23 * 60 * 60_000) {
    throw new CheckoutError(409, "Payment needs review. Please contact support.");
  }
  return stripe.paymentIntents.create({
    amount: order.total,
    currency: "eur",
    automatic_payment_methods: { enabled: true, allow_redirects: "always" },
    metadata: { orderId: order._id.toString() },
  }, { idempotencyKey: `neonkeys:create:${order._id}` });
}

const cancelable = ["requires_payment_method", "requires_confirmation", "requires_action"];
const unlock = { paymentLock: 1, paymentLockUntil: 1 };
class DeliveryError extends Error {}

// O pagamento sobrevive à falha da transação de entrega, incluindo uma queda do processo.
async function fulfill(order: CheckoutOrder, intent: Stripe.PaymentIntent, paymentLock: string) {
  const guard = {
    _id: order._id, userId: order.userId, paymentLock,
    stripePaymentIntentId: intent.id, total: intent.amount, currency: "EUR",
    fulfillmentStatus: { $in: ["pending", "failed"] },
  };
  const confirmed = await OrderModel.updateOne({
    ...guard, paymentStatus: { $in: ["pending", "processing", "paid"] },
  }, {
    $set: { paymentStatus: "paid", stripeStatus: "succeeded", fulfillmentStatus: "pending" },
    $unset: { paymentAttemptFailed: 1 },
  }, { writeConcern: { w: "majority" } });
  if (!confirmed.matchedCount) throw busy();

  const paid = { ...guard, paymentStatus: "paid", stripeStatus: "succeeded" };
  try {
    await inventoryTransaction(async (session) => {
      const completed = await OrderModel.updateOne(paid, {
        $set: { fulfillmentStatus: "completed", "items.$[].fulfillment.status": "completed" },
        $unset: unlock,
      }, { session });
      if (!completed.matchedCount) throw busy();
      await finishCheckout(session, order._id, order.items, "delivered");
    });
  } catch {
    // Se o commit ocorreu e a resposta se perdeu, o filtro já não corresponde.
    await OrderModel.updateOne(paid, {
      $set: { fulfillmentStatus: "failed" }, $unset: unlock,
    }).catch(() => undefined);
    throw new DeliveryError();
  }
  return { state: "completed" } as const;
}

async function synchronize(
  stripe: Stripe, snapshot: CheckoutOrder, action: Action, eventIntent?: Stripe.PaymentIntent,
) {
  if (snapshot.paymentStatus === "canceled") return { state: "canceled" } as const;
  if (snapshot.paymentStatus === "paid" && snapshot.fulfillmentStatus === "completed") {
    return { state: "completed" } as const;
  }
  if (!["pending", "processing", "paid"].includes(snapshot.paymentStatus)) {
    return { state: "closed" } as const;
  }

  const paymentLock = randomUUID();
  const order: CheckoutOrder | null = await OrderModel.findOneAndUpdate({
    _id: snapshot._id, userId: snapshot.userId, attemptId: snapshot.attemptId,
    ...(eventIntent && { stripePaymentIntentId: eventIntent.id }),
    paymentStatus: { $in: ["pending", "processing", "paid"] },
    fulfillmentStatus: { $in: ["pending", "failed"] },
    $or: [{ paymentLockUntil: null }, { paymentLockUntil: { $lte: new Date() } }],
  }, {
    $set: { paymentLock, paymentLockUntil: new Date(Date.now() + 90_000) },
  }, { returnDocument: "after" }).lean();
  if (!order) throw busy();

  const guard = { _id: order._id, userId: order.userId, paymentLock };
  try {
    let intent = await resolveIntent(stripe, order);
    verifyIntent(order, intent);
    // Persistir a associação antes de devolver o segredo ou iniciar o cancelamento.
    if (!order.stripePaymentIntentId) {
      const bound = await OrderModel.updateOne(
        { ...guard, stripePaymentIntentId: { $exists: false } },
        { $set: { stripePaymentIntentId: intent.id } },
      );
      if (!bound.matchedCount) throw busy();
      order.stripePaymentIntentId = intent.id;
      // Uma repetição idempotente pode devolver a resposta original da criação.
      intent = await stripe.paymentIntents.retrieve(intent.id);
      verifyIntent(order, intent);
    }

    if (intent.status === "succeeded") return await fulfill(order, intent, paymentLock);
    if (order.paymentStatus === "paid" || order.stripeStatus === "succeeded" ||
        eventIntent?.status === "succeeded" || intent.amount_received !== 0) throw busy();

    const shouldCancel = action === "cancel" || order.checkoutExpiresAt.getTime() <= Date.now();
    if (shouldCancel && cancelable.includes(intent.status)) {
      intent = await stripe.paymentIntents.cancel(intent.id, {}, {
        idempotencyKey: `neonkeys:cancel:${order._id}`,
      });
      verifyIntent(order, intent);
      if (intent.status !== "canceled") throw busy();
    }

    return await recordUnpaid(order, intent, paymentLock, action, shouldCancel);
  } catch (error) {
    // Falha ambígua: conservar a encomenda e TODAS as reservas. O bloqueio
    // expira mesmo se o MongoDB estiver indisponível neste momento.
    await OrderModel.updateOne(guard, { $unset: unlock }).catch(() => undefined);
    throw error;
  }
}

async function recordUnpaid(
  order: CheckoutOrder, intent: Stripe.PaymentIntent, paymentLock: string,
  action: Action, shouldCancel: boolean,
) {
  const filter = {
    _id: order._id, userId: order.userId, paymentLock, stripePaymentIntentId: intent.id,
    paymentStatus: { $in: ["pending", "processing"] },
  };
  if (intent.status === "canceled") {
    await inventoryTransaction(async (session) => {
      const updated = await OrderModel.updateOne(filter, {
        $set: { paymentStatus: "canceled", stripeStatus: "canceled" },
        $unset: { ...unlock, paymentAttemptFailed: 1 },
      }, { session });
      if (!updated.matchedCount) throw busy();
      await finishCheckout(session, order._id, order.items, "cancelled");
    });
    return { state: "canceled" } as const;
  }

  // Uma autorização externa já iniciada não deve originar outra confirmação.
  const awaitingAction = intent.status === "requires_action";
  const ready = !shouldCancel && !awaitingAction && cancelable.includes(intent.status);
  const paymentAttemptFailed = intent.status === "requires_payment_method" && !!intent.last_payment_error;
  const updated = await OrderModel.updateOne(filter, {
    $set: { stripeStatus: intent.status, paymentStatus: ready ? "pending" : "processing", paymentAttemptFailed },
    $unset: unlock,
  });
  if (!updated.matchedCount) throw busy();
  if (awaitingAction) return { state: "requires_action" } as const;
  if (!ready) return { state: "processing" } as const;
  if (action !== "start") return { state: paymentAttemptFailed ? "retryable" : "pending" } as const;
  if (!intent.payment_method_types?.length) {
    throw new CheckoutError(409, "No payment methods are available. Cancel this attempt or contact support.");
  }
  if (!intent.client_secret || Date.now() >= order.checkoutExpiresAt.getTime()) throw busy();
  return {
    state: "ready" as const,
    clientSecret: intent.client_secret,
    paymentMethodTypes: intent.payment_method_types,
    amount: order.total,
    items: order.items.map((item) => ({
      productId: item.productId.toString(), unitSalePrice: item.unitSalePrice,
    })),
  };
}

// Recuperação limitada durante o checkout.
export async function reconcileExpiredPayments(
  stripe: Stripe,
  scope: { userId: string } | { productId: string },
  except: string,
) {
  const expired: CheckoutOrder[] = await OrderModel.find({
    ...("userId" in scope ? { userId: scope.userId } : { "items.productId": new Types.ObjectId(scope.productId) }),
    attemptId: { $exists: true, $ne: except },
    checkoutExpiresAt: { $lte: new Date() }, paymentStatus: { $in: ["pending", "processing"] },
    fulfillmentStatus: { $in: ["pending", "failed"] },
  }).sort({ updatedAt: 1 }).limit(2).lean();
  for (const order of expired) {
    try {
      await synchronize(stripe, order, "status");
    } catch {
      console.error("Expired payment reconciliation pending");
    }
  }
}

export async function checkout(buyer: Buyer, request: CheckoutRequest) {
  const stripe = paymentStripe();
  await connectDB();
  if (request.action === "start") {
    await reconcileExpiredPayments(stripe, { userId: buyer.id }, request.attemptId);
  }
  const order = await getOrder(buyer, request, (productId) =>
    reconcileExpiredPayments(stripe, { productId }, request.attemptId));
  try {
    return await synchronize(stripe, order, request.action);
  } catch (error) {
    if (error instanceof DeliveryError) return { state: "delivery_pending" } as const;
    throw error;
  }
}

// O evento identifica a tentativa. A leitura atual na Stripe decide a transição.
export async function reconcilePaymentIntent(stripe: Stripe, eventIntent: Stripe.PaymentIntent) {
  await connectDB();
  const order: CheckoutOrder | null = await OrderModel.findOne({
    stripePaymentIntentId: eventIntent.id, attemptId: { $type: "string" },
  }).lean();
  if (!order) {
    // O pedido pode ter chegado durante a associação local. Não associar por metadata.
    const id = eventIntent.metadata?.orderId;
    if (id && Types.ObjectId.isValid(id) && await OrderModel.findOne({
      _id: new Types.ObjectId(id), attemptId: { $type: "string" },
    }).lean()) throw busy();
    return;
  }
  verifyIntent(order, eventIntent);
  await synchronize(stripe, order, "status", eventIntent);
}

// A varredura global é exclusiva do cron autenticado em produção.
export async function reconcilePaymentBatch() {
  if (process.env.VERCEL_ENV !== "production") throw new Error("Global reconciliation disabled");
  await connectDB();
  const now = new Date();
  const orders: CheckoutOrder[] = await OrderModel.find({
    attemptId: { $type: "string" },
    paymentStatus: { $in: ["pending", "processing", "paid"] },
    fulfillmentStatus: { $in: ["pending", "failed"] },
    $and: [
      { $or: [{ paymentLockUntil: null }, { paymentLockUntil: { $lte: now } }] },
      { $or: [
        { checkoutExpiresAt: { $lte: now } },
        { stripePaymentIntentId: { $type: "string" }, updatedAt: { $lte: new Date(Date.now() - 60_000) } },
        { paymentStatus: "paid" },
      ] },
    ],
  }).sort({ updatedAt: 1, _id: 1 }).limit(5).lean();
  let failed = 0;
  if (orders.length) {
    const stripe = paymentStripe();
    for (const order of orders) {
      try {
        await synchronize(stripe, order, "status");
      } catch {
        failed++;
      }
    }
  }
  return { scanned: orders.length, failed };
}
