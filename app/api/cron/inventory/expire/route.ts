import { createHash, timingSafeEqual } from "node:crypto";
import { recoverExpiredReservations } from "@/src/lib/inventory/reservations";
import { reconcilePaymentBatch } from "@/src/lib/payments/paymentIntent";
import { processStockQueue } from "@/src/lib/eneba/stockQueue";

export const runtime = "nodejs";
export const maxDuration = 300;

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  // Nunca executar uma varredura global na staging partilhada.
  if (process.env.VERCEL_ENV !== "production" || !secret) {
    return new Response(null, { status: 404 });
  }
  const authorization = request.headers.get("authorization");
  if (!authorization || !timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`))) {
    return new Response(null, { status: 401 });
  }

  try {
    if (process.env.ENEBA_PROD_CRON === "true" && process.env.ENEBA_ENV !== "production") {
      return new Response(null, { status: 404 });
    }
    const stock = process.env.ENEBA_PROD_CRON === "true" ? await processStockQueue(25) : undefined;
    const result = await recoverExpiredReservations();
    const payments = await reconcilePaymentBatch();
    return Response.json({ ...result, payments, stock }, {
      status: result.failed || payments.failed || stock?.failed ? 503 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "Inventory recovery failed" }, { status: 503 });
  }
}
