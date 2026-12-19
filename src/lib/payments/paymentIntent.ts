import "server-only";

import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import type Stripe from "stripe";
import { connectDB } from "@/src/lib/mongodb";
import { OrderModel } from "@/src/models/order";
import { inventoryTransaction, releaseCanceledCheckout } from "@/src/lib/inventory/reservations";
import { CheckoutError, getOrder, type Buyer, type CheckoutOrder, type CheckoutRequest } from "./orders";
import { testStripe } from "./stripe";

type Action = CheckoutRequest["action"];
const busy = () => new CheckoutError(409, "Checkout is being updated. Please retry shortly.");

function verifyIntent(order: CheckoutOrder, intent: Stripe.PaymentIntent) {
  if (
    intent.livemode !== false || intent.metadata.orderId !== order._id.toString() ||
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

async function synchronize(stripe: Stripe, snapshot: CheckoutOrder, action: Action) {
  if (snapshot.paymentStatus === "canceled") return { state: "canceled" } as const;
  if (!["pending", "processing"].includes(snapshot.paymentStatus) || snapshot.stripeStatus === "succeeded") {
    return { state: "processing" } as const;
  }

  const paymentLock = randomUUID();
  const order: CheckoutOrder | null = await OrderModel.findOneAndUpdate({
    _id: snapshot._id, userId: snapshot.userId, attemptId: snapshot.attemptId,
    paymentStatus: { $in: ["pending", "processing"] },
    stripeStatus: { $ne: "succeeded" },
    $or: [{ paymentLockUntil: null }, { paymentLockUntil: { $lte: new Date() } }],
  }, {
    $set: { paymentLock, paymentLockUntil: new Date(Date.now() + 90_000) },
  }, { returnDocument: "after" }).lean();
  if (!order) throw busy();

  const guard = { _id: order._id, userId: order.userId, paymentLock };
  const unlock = { paymentLock: 1, paymentLockUntil: 1 };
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
    }

    const shouldCancel = action === "cancel" || order.checkoutExpiresAt.getTime() <= Date.now();
    const cancelable = ["requires_payment_method", "requires_confirmation", "requires_action"];
    if (shouldCancel && cancelable.includes(intent.status)) {
      intent = await stripe.paymentIntents.cancel(intent.id, {}, {
        idempotencyKey: `neonkeys:cancel:${order._id}`,
      });
      verifyIntent(order, intent);
    }

    const filter = {
      ...guard, stripePaymentIntentId: intent.id,
      paymentStatus: { $in: ["pending", "processing"] },
    };
    if (intent.status === "canceled") {
      await inventoryTransaction(async (session) => {
        const updated = await OrderModel.updateOne(filter, {
          $set: { paymentStatus: "canceled", stripeStatus: "canceled" }, $unset: unlock,
        }, { session });
        if (!updated.matchedCount) throw busy();
        await releaseCanceledCheckout(session, order._id, order.items);
      });
      return { state: "canceled" } as const;
    }

    // Mesmo "succeeded" fica pendente de confirmação pelo futuro webhook.
    // Uma autorização externa já iniciada não deve originar outra confirmação.
    const awaitingAction = intent.status === "requires_action";
    const ready = !shouldCancel && !awaitingAction && cancelable.includes(intent.status);
    const updated = await OrderModel.updateOne(filter, {
      $set: { stripeStatus: intent.status, paymentStatus: ready ? "pending" : "processing" },
      $unset: unlock,
    });
    if (!updated.matchedCount) throw busy();
    if (awaitingAction) return { state: "requires_action" } as const;
    if (!ready) return { state: "processing" } as const;
    if (action !== "start") return { state: "pending" } as const;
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
  } catch (error) {
    // Falha ambígua: conservar a encomenda e TODAS as reservas. O bloqueio
    // expira mesmo se o MongoDB estiver indisponível neste momento.
    await OrderModel.updateOne(guard, { $unset: unlock }).catch(() => undefined);
    throw error;
  }
}

// Reutilizável por um futuro worker, sem expor segredos ou dados de outras contas.
export async function reconcileExpiredPayments(
  stripe: Stripe,
  scope: { userId: string } | { productId: string },
  except: string,
) {
  const expired: CheckoutOrder[] = await OrderModel.find({
    ...("userId" in scope ? { userId: scope.userId } : { "items.productId": new Types.ObjectId(scope.productId) }),
    attemptId: { $exists: true, $ne: except },
    checkoutExpiresAt: { $lte: new Date() }, paymentStatus: { $in: ["pending", "processing"] },
    stripeStatus: { $ne: "succeeded" },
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
  const stripe = testStripe();
  await connectDB();
  if (request.action === "start") {
    await reconcileExpiredPayments(stripe, { userId: buyer.id }, request.attemptId);
  }
  const order = await getOrder(buyer, request, (productId) =>
    reconcileExpiredPayments(stripe, { productId }, request.attemptId));
  return synchronize(stripe, order, request.action);
}
