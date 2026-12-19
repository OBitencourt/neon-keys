import "server-only";
import Stripe from "stripe";

export function testStripe() {
  const secret = process.env.STRIPE_SECRET_KEY;
  const publishable = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  if (!secret?.startsWith("sk_test_") || !publishable?.startsWith("pk_test_")) {
    throw new Error("Stripe test configuration required");
  }
  return new Stripe(secret, { timeout: 10_000, maxNetworkRetries: 1 });
}
