import { auth } from "@/src/lib/auth";
import { CheckoutError, checkoutRequest } from "@/src/lib/payments/orders";
import { checkout } from "@/src/lib/payments/paymentIntent";

export const runtime = "nodejs";

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if ((origin && origin !== new URL(request.url).origin) ||
      request.headers.get("sec-fetch-site") === "cross-site") {
    return reply({ error: "Forbidden" }, 403);
  }
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return reply({ error: "Please sign in again." }, 401);
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
      return reply({ error: "Expected JSON." }, 415);
    }
    const input = checkoutRequest.safeParse(await request.json().catch(() => null));
    if (!input.success) return reply({ error: "Invalid checkout request." }, 400);
    return reply(await checkout(session.user, input.data));
  } catch (error) {
    if (error instanceof CheckoutError) {
      return reply({ error: error.message, noOrder: error.noOrder }, error.status);
    }
    return reply({ error: "Unable to verify payment. Retry this checkout or contact support." }, 503);
  }
}
