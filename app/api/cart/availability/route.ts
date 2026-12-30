import { z } from "zod";
import { getCartProducts } from "@/src/lib/products";
import { MAX_PRODUCTS, MAX_QUANTITY } from "@/src/utils/availability";

const input = z.strictObject({
  ids: z.array(z.string().regex(/^[a-f\d]{24}$/i).toLowerCase()).min(1).max(MAX_PRODUCTS)
    .refine((ids) => new Set(ids).size === ids.length),
  quantities: z.array(z.number().int().min(1).max(MAX_QUANTITY)).max(MAX_PRODUCTS).optional(),
}).refine(({ ids, quantities }) => !quantities || quantities.length === ids.length);

function reply(status: number, body: unknown) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply(400, { error: "Invalid cart." });
  try {
    return reply(200, { products: await getCartProducts(parsed.data.ids, parsed.data.quantities) });
  } catch {
    return reply(503, { error: "Could not check availability." });
  }
}
