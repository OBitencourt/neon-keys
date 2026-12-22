import "server-only";
import { z } from "zod";
import { enebaGraphQL } from "@/src/lib/eneba/client";

const CREATE_AUCTION = `
  mutation CreateAuction($input: S_API_CreateAuctionInput!) {
    S_createAuction(input: $input) {
      success
      actionId
      auctionId
    }
  }
`;

type CreateAuctionResponse = {
  S_createAuction: {
    success: boolean;
    actionId: string | null;
    auctionId: string | null;
  };
};

type CreateAuctionInput = {
  enebaProductId: string;
  price: number;
  stock: number;
};

export function canCreateSandboxAuction() {
  return process.env.ENEBA_ENV === "sandbox" &&
    process.env.VERCEL_ENV !== "production" &&
    process.env.ENEBA_ALLOW_SANDBOX_CREATION === "true";
}

export async function createEnebaAuction({
  enebaProductId,
  price,
  stock,
}: CreateAuctionInput) {
  if (!canCreateSandboxAuction()) {
    throw new Error("Auction creation restricted to sandbox");
  }

  if (
    !z.uuid().safeParse(enebaProductId).success ||
    !Number.isSafeInteger(Math.round(price * 100)) ||
    Math.round(price * 100) / 100 !== price ||
    price <= 0 ||
    !Number.isSafeInteger(stock) ||
    stock <= 0
  ) {
    throw new Error("Invalid auction price or stock");
  }

  const response = await enebaGraphQL<CreateAuctionResponse>(
    CREATE_AUCTION,
    {
      input: {
        productId: enebaProductId,
        enabled: false,
        wholesale: false,
        declaredStock: stock,
        price: {
          amount: Math.round(price * 100),
          currency: "EUR",
        },
      },
    },
  );

  const result = response.S_createAuction;

  if (
    result?.success !== true ||
    !result.auctionId || !z.uuid().safeParse(result.auctionId).success ||
    !result.actionId || !z.uuid().safeParse(result.actionId).success
  ) {
    throw new Error("Eneba did not confirm auction initiation");
  }

  return {
    auctionId: result.auctionId,
    actionId: result.actionId,
  };
}