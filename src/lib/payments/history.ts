import "server-only";

import { OrderModel } from "@/src/models/order";
import type { Order, OrderStatus } from "@/src/types/order";
import type { CheckoutOrder } from "./orders";

export function deliveredOrdersFor(userId: string) {
  return {
    userId,
    attemptId: { $type: "string", $ne: "" },
    stripePaymentIntentId: { $type: "string", $ne: "" },
    paymentStatus: "paid",
    stripeStatus: "succeeded",
    fulfillmentStatus: "completed",
  };
}

type HistoryRow = Pick<CheckoutOrder, "_id" | "createdAt" | "total" | "paymentStatus" |
  "fulfillmentStatus" | "stripeStatus"> & {
  items: Order["items"];
  paymentAttemptFailed?: boolean;
};

function orderStatus(row: HistoryRow): OrderStatus {
  switch (row.paymentStatus) {
    case "paid":
      return row.fulfillmentStatus === "completed" && row.stripeStatus === "succeeded"
        ? "completed" : "paid";
    case "canceled":
    case "refunded":
    case "failed":
    case "processing":
      return row.paymentStatus;
    default:
      return row.paymentAttemptFailed ? "retryable" : "pending";
  }
}

export async function orderHistory(userId: string): Promise<Order[]> {
  const rows: HistoryRow[] = await OrderModel.find({
    userId, currency: "EUR", attemptId: { $type: "string", $ne: "" },
  }).sort({ createdAt: -1, _id: -1 }).select(
    "_id createdAt items.name items.platform items.quantity items.unitSalePrice " +
    "total paymentStatus paymentAttemptFailed stripeStatus fulfillmentStatus",
  ).lean();

  // Enviar apenas os dados da compra, mesmo se a projeção mudar no futuro.
  return rows.map((row) => ({
    id: String(row._id),
    createdAt: row.createdAt.getTime(),
    items: row.items.map(({ name, platform, quantity, unitSalePrice }) => ({
      name, platform, quantity, unitSalePrice,
    })),
    total: row.total,
    status: orderStatus(row),
  }));
}
