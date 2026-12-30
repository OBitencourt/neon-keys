import "server-only";
import Stripe from "stripe";
import { nonProductionDatabase, productionDatabase } from "@/src/lib/databaseScope";

export function livePayments() {
  return process.env.VERCEL_ENV === "production" && process.env.STRIPE_LIVE_ENABLED === "true";
}

export function paymentStripe() {
  const publishable = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  const secret = process.env.STRIPE_SECRET_KEY;
  if (livePayments()) {
    productionDatabase(process.env);
    if (process.env.VERCEL !== "1" || !secret?.startsWith("sk_live_") ||
        !publishable?.startsWith("pk_live_") || !process.env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_")) {
      throw new Error("Stripe production configuration required");
    }
    return new Stripe(secret, { timeout: 10_000, maxNetworkRetries: 1 });
  }
  if (process.env.VERCEL_ENV === "production" || process.env.ENEBA_ENV === "production" ||
      process.env.STRIPE_LIVE_ENABLED === "true") {
    throw new Error("Test payments cannot use commercial inventory");
  }
  nonProductionDatabase(process.env);
  if (!secret?.startsWith("sk_test_") || !publishable?.startsWith("pk_test_")) {
    throw new Error("Stripe test configuration required");
  }
  return new Stripe(secret, { timeout: 10_000, maxNetworkRetries: 1 });
}
