import { auth } from "@/src/lib/auth";
import { connectDB } from "@/src/lib/mongodb";
import { readCheckoutKeys } from "@/src/lib/inventory/reservations";
import type { CheckoutOrder } from "@/src/lib/payments/orders";
import { OrderModel } from "@/src/models/order";

export const runtime = "nodejs";

function reply(status: number, body: unknown = {}) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply(403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return reply(415);
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return reply(401);
    const input = await request.json().catch(() => null);
    if (typeof input?.orderId !== "string" || !/^[a-f\d]{24}$/i.test(input.orderId)) return reply(400);

    await connectDB();
    const order: CheckoutOrder | null = await OrderModel.findOne({
      _id: input.orderId, userId: session.user.id,
      attemptId: { $type: "string" }, stripePaymentIntentId: { $type: "string" },
      paymentStatus: "paid", stripeStatus: "succeeded", fulfillmentStatus: "completed",
    }).lean();
    if (!order) return reply(404);

    const items = [];
    for (const line of order.items) {
      items.push({ name: line.name, keys: await readCheckoutKeys(order._id, line) });
    }
    return reply(200, { items });
  } catch {
    return reply(503);
  }
}
