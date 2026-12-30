import { createHash, timingSafeEqual } from "node:crypto";
import { recoverExpiredReservations } from "@/src/lib/inventory/reservations";
import { livePayments } from "@/src/lib/payments/stripe";
import { reconcilePaymentBatch } from "@/src/lib/payments/paymentIntent";
import { processStockQueue } from "@/src/lib/eneba/stockQueue";

export const runtime = "nodejs";
export const maxDuration = 300;

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (process.env.VERCEL_ENV !== "production" || !secret) {
    return new Response(null, { status: 404 });
  }
  const authorization = request.headers.get("authorization");
  if (!authorization || !timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`))) {
    return new Response(null, { status: 401 });
  }

  try {
    const sync = process.env.ENEBA_STOCK_SYNC_ENABLED === "true";
    if (sync && (process.env.ENEBA_ENV !== "production" || process.env.ENEBA_CALLBACKS_ENABLED !== "true")) {
      return new Response(null, { status: 404 });
    }
    const stock = sync ? await processStockQueue(25) : undefined;
    const result = await recoverExpiredReservations();
    const payments = livePayments() ? await reconcilePaymentBatch() : undefined;
    return Response.json({ ...result, payments, stock }, {
      status: result.failed || payments?.failed || stock?.failed ? 503 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "Inventory recovery failed" }, { status: 503 });
  }
}
