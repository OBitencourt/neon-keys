import "server-only";
import { z } from "zod";
import { enebaGraphQL } from "./client";
import { identity } from "../../../scripts/eneba-catalog-plan.mjs";

const stockPage = z.object({
  edges: z.array(z.object({
    node: z.object({
      id: z.uuid(),
      product: z.object({
        id: z.uuid(), name: z.string(),
        slug: z.string().nullish(), isSellable: z.boolean().optional(), releasedAt: z.string().nullish(),
        drm: z.object({ slug: z.string() }).nullable(),
        type: z.object({ value: z.string() }).nullable(),
        regions: z.array(z.object({ code: z.string() })).nullable(),
      }),
      price: z.object({ amount: z.number().int(), currency: z.string() }),
      declaredStock: z.number().int().nullable(),
      onHand: z.number().int().nonnegative().optional(), onHold: z.number().int().nonnegative().optional(),
      unitsSold: z.number().int().nonnegative().optional(),
      countryPrices: z.array(z.object({
        country: z.string(), price: z.object({ amount: z.number().int(), currency: z.string() }),
      })).optional(),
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
          id product { id name slug releasedAt isSellable drm { slug } type { value } regions { code } }
          price { amount currency } countryPrices { country price { amount currency } }
          declaredStock onHand onHold unitsSold status enabled blocked hidden wholesale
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

export type SellerAuction = Awaited<ReturnType<typeof sellerStock>>["auctions"][number];
export type SellerLink = { auctionId: string; productId: string; referenceCents: number; identity: string };

export function verifyListing(auction: SellerAuction, link: SellerLink, pilot = false) {
  const game = auction.product;
  if (auction.id !== link.auctionId || game.id !== link.productId || !game.isSellable ||
      game.type?.value.toLowerCase() !== "game" || !game.drm || !game.regions?.length ||
      identity(game) !== link.identity || auction.blocked !== false || auction.hidden !== false ||
      auction.wholesale || !auction.countryPrices ||
      // O callback comercial exige EUR e nunca aceita menos do que o preço base.
      auction.countryPrices.some(({ country, price }) => !country || price?.currency !== "EUR" ||
        !Number.isSafeInteger(price.amount) || price.amount < link.referenceCents) ||
      !game.releasedAt || !(Date.parse(game.releasedAt) <= Date.now()) ||
      auction.price.currency !== "EUR" || !Number.isSafeInteger(link.referenceCents) ||
      auction.price.amount !== link.referenceCents || link.referenceCents <= 0 ||
      !["ACTIVE", "INACTIVE", "DISABLED"].includes(auction.status)) {
    throw new Error("Unverified seller listing");
  }
  if (pilot && (auction.enabled !== false || auction.status === "ACTIVE" || auction.onHand !== 0 || auction.onHold !== 0)) {
    throw new Error("Pilot requires an inactive empty listing without holds");
  }
}

export async function readListing(link: SellerLink, pilot = false) {
  const { auctions, next } = await sellerStock({ stockId: link.auctionId });
  if (next || auctions.length !== 1) throw new Error("Ambiguous seller listing");
  verifyListing(auctions[0], link, pilot);
  return auctions[0];
}
