import "server-only";
import Stripe from "stripe";

export function livePayments() {
  return process.env.VERCEL_ENV === "production" && process.env.STRIPE_LIVE_ENABLED === "true";
}

export function paymentStripe() {
  const publishable = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  if (livePayments()) {
    const secret = process.env.STRIPE_LIVE_SECRET_KEY;
    const database = process.env.PRODUCTION_DATABASE;
    const uri = new URL(process.env.MONGODB_URI ?? "about:blank");
    if (process.env.VERCEL !== "1" || !secret?.startsWith("sk_live_") ||
        !publishable?.startsWith("pk_live_") || !process.env.STRIPE_LIVE_WEBHOOK_SECRET?.startsWith("whsec_") ||
        process.env.STRIPE_SECRET_KEY || process.env.STRIPE_WEBHOOK_SECRET ||
        !database || !/^[a-zA-Z0-9_-]+$/.test(database) || /staging/i.test(database) ||
        uri.protocol !== "mongodb+srv:" || !uri.hostname.endsWith(".mongodb.net") ||
        uri.hostname !== process.env.PRODUCTION_ATLAS_HOST || uri.pathname !== "/" + database) {
      throw new Error("Stripe production configuration required");
    }
    return new Stripe(secret, { timeout: 10_000, maxNetworkRetries: 1 });
  }
  if (process.env.VERCEL_ENV === "production" || process.env.ENEBA_ENV === "production" ||
      process.env.STRIPE_LIVE_ENABLED === "true" || process.env.STRIPE_LIVE_SECRET_KEY ||
      (process.env.MONGODB_URI && new URL(process.env.MONGODB_URI).pathname !== "/neonkeys-staging")) {
    throw new Error("Test payments cannot use commercial inventory");
  }
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret?.startsWith("sk_test_") || !publishable?.startsWith("pk_test_")) {
    throw new Error("Stripe test configuration required");
  }
  return new Stripe(secret, { timeout: 10_000, maxNetworkRetries: 1 });
}
