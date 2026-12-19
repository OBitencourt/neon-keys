import "server-only";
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

export async function createEnebaAuction({
  enebaProductId,
  price,
  stock,
}: CreateAuctionInput) {
  if (process.env.ENEBA_ENV !== "sandbox") {
    throw new Error("Auction creation restricted to sandbox");
  }

  if (
    !Number.isFinite(price) ||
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
    !result?.success ||
    !result.auctionId ||
    !result.actionId
  ) {
    throw new Error("Eneba did not confirm auction initiation");
  }

  return {
    auctionId: result.auctionId,
    actionId: result.actionId,
  };
}