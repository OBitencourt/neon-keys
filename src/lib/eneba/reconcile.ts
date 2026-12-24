import "server-only";
import type { RegionInput } from "@/src/config/regions";
import { getPlatformMatch, getRegionMatch, normalizeValue } from "@/src/utils/regionNormalizer";
import { auctionAction, sellerStock } from "./stock";

export type AuctionReference = {
  productId: string;
  status?: string;
  auctionId?: string | null;
  actionId?: string | null;
  submittedStock?: number;
};

type LocalGame = RegionInput & { name: string; platform: string; type: string; salePrice: number };

export async function inspectAuction(ref: AuctionReference, game: LocalGame) {
  const state = ref.actionId ? await auctionAction(ref.actionId) : null;
  if (state === "FAILED") {
    return { status: "failed", reason: "Eneba rejected the creation. Review before retrying." };
  }
  if (state === "NEW") {
    return { status: "creating", reason: "Action pending. Check again later." };
  }

  const { auctions, next } = await sellerStock(
    ref.auctionId ? { stockId: ref.auctionId } : { productId: ref.productId },
  );
  // Uma coincidência de produto não prova a autoria de uma criação sem resposta.
  if (!ref.auctionId || next || auctions.length > 1) {
    return {
      status: "needs_review",
      reason: auctions.length ? "Verify remote auction ownership." : "Creation outcome unknown.",
    };
  }
  const [auction] = auctions;
  if (!auction) {
    return { status: "needs_review", reason: "Auction not yet visible in seller stock. Check again." };
  }

  if (auction.id !== ref.auctionId || auction.product.id !== ref.productId ||
      game.type !== "Game" || normalizeValue(auction.product.name) !== normalizeValue(game.name) ||
      normalizeValue(auction.product.type?.value ?? "") !== "game" ||
      !getPlatformMatch(game.platform, auction.product.drm?.slug ?? null) ||
      getRegionMatch(game, auction.product.regions?.map((r) => r.code) ?? []) === "mismatch" ||
      auction.price.currency !== "EUR" || auction.price.amount / 100 !== game.salePrice ||
      auction.declaredStock === null ||
      (ref.status !== "published" && ref.submittedStock != null && auction.declaredStock !== ref.submittedStock) ||
      auction.enabled || auction.wholesale === true || auction.blocked === true ||
      !["INACTIVE", "DISABLED"].includes(auction.status)) {
    return { status: "needs_review", reason: "Check auction identity, price, stock and selling status." };
  }

  // Após 24 h a ação pode ter desaparecido. O ID atribuído e S_stock
  // permitem confirmar a existência do anúncio sem nova criação.
  return { status: "published", reason: "Sandbox listing confirmed. Sales disabled." };
}
