import "server-only";

import type { Types } from "mongoose";
import { ProductKeyModel } from "@/src/models/productKey";

// Mesmo predicado de elegibilidade usado na alocação transacional.
export async function availableQuantities(ids: Types.ObjectId[]) {
  const quantities = new Map<string, number>();
  if (!ids.length) return quantities;
  const rows = await ProductKeyModel.aggregate<{ _id: Types.ObjectId; quantity: number }>([
    { $match: { productId: { $in: ids }, status: "available", deliveredAt: null, reservationItemId: null } },
    { $group: { _id: "$productId", quantity: { $sum: 1 } } },
  ]);
  for (const row of rows) quantities.set(String(row._id), row.quantity);
  return quantities;
}
