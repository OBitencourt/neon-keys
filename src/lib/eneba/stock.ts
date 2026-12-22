import "server-only";
import { z } from "zod";
import { enebaGraphQL } from "./client";

const stockPage = z.object({
  edges: z.array(z.object({
    node: z.object({
      id: z.uuid(),
      product: z.object({
        id: z.uuid(), name: z.string(),
        drm: z.object({ slug: z.string() }).nullable(),
        type: z.object({ value: z.string() }).nullable(),
        regions: z.array(z.object({ code: z.string() })).nullable(),
      }),
      price: z.object({ amount: z.number().int(), currency: z.string() }),
      declaredStock: z.number().int().nullable(),
      status: z.enum(["ACTIVE", "INACTIVE", "CONFIRMATION_PENDING", "BLOCKED", "REJECTED", "DISABLED"]),
      enabled: z.boolean(),
      blocked: z.boolean().nullable(),
      hidden: z.boolean().nullable(),
      wholesale: z.boolean().nullable(),
    }),
  })),
  pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
});

const STOCK = `
  query SellerStock($stockId: S_Uuid, $productId: S_Uuid, $after: String) {
    S_stock(stockId: $stockId, productId: $productId, after: $after, first: 50) {
      edges {
        node {
          id product { id name drm { slug } type { value } regions { code } } price { amount currency }
          declaredStock status enabled blocked hidden wholesale
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export async function sellerStock(filter: { stockId?: string; productId?: string; after?: string }) {
  const data = await enebaGraphQL<{ S_stock: unknown }>(STOCK, filter);
  const page = stockPage.parse(data.S_stock);
  const { hasNextPage, endCursor } = page.pageInfo;
  if (hasNextPage && (!endCursor || endCursor === filter.after)) {
    throw new Error("Invalid stock cursor");
  }
  return { auctions: page.edges.map(({ node }) => node), next: hasNextPage ? endCursor : null };
}

export async function auctionAction(actionId: string) {
  const data = await enebaGraphQL<{ A_action: unknown }>(`
    query AuctionAction($actionId: A_Uuid!) {
      A_action(actionId: $actionId) { id state }
    }
  `, { actionId });
  // null é documentado tanto antes do início como após 24 horas.
  if (data.A_action === null) return null;
  return z.object({
    id: z.literal(actionId),
    state: z.enum(["NEW", "COMPLETED", "FAILED"]),
  }).parse(data.A_action).state;
}
