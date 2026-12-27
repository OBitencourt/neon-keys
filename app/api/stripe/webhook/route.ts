import type Stripe from "stripe";
import { reconcilePaymentIntent } from "@/src/lib/payments/paymentIntent";
import { livePayments, paymentStripe } from "@/src/lib/payments/stripe";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const live = livePayments();
  const secret = live ? process.env.STRIPE_LIVE_WEBHOOK_SECRET : process.env.STRIPE_WEBHOOK_SECRET;
  const signature = request.headers.get("stripe-signature");
  if (!secret) return new Response(null, { status: 503 });
  if (!signature) return new Response(null, { status: 400 });

  let stripe: Stripe;
  try {
    stripe = paymentStripe();
  } catch {
    return new Response(null, { status: 503 });
  }

  let event: Stripe.Event;
  try {
    const raw = new Uint8Array(await request.arrayBuffer());
    event = stripe.webhooks.constructEvent(raw, signature, secret);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (event.livemode !== live) return new Response(null, { status: 400 });

  switch (event.type) {
    case "payment_intent.succeeded":
    case "payment_intent.processing":
    case "payment_intent.payment_failed":
    case "payment_intent.canceled": {
      const intent = event.data.object;
      if (intent?.object !== "payment_intent" || intent.livemode !== live ||
          typeof intent.id !== "string" || !intent.id.startsWith("pi_")) {
        return new Response(null, { status: 400 });
      }
      try {
        await reconcilePaymentIntent(stripe, intent);
      } catch {
        // Pedir reenvio sem enviar nem registar o payload ou os erros do SDK.
        return new Response(null, { status: 503 });
      }
    }
  }
  return new Response(null, { status: 200 });
}
