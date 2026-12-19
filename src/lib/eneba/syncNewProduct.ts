import "server-only";

import { connectDB } from "@/src/lib/mongodb";
import { ProductModel } from "@/src/models/product";
import { ProductKeyModel } from "@/src/models/productKey";
import { enebaGraphQL } from "@/src/lib/eneba/client";
import { createEnebaAuction } from "./createAuction";
import {
  normalizeValue,
  getPlatformMatch,
  getRegionMatch,
} from "@/src/utils/regionNormalizer";

const GET_PRODUCT = `
  query GetEnebaProduct($productId: S_Uuid!) {
    S_product(productId: $productId) {
      name
      drm { slug }
      regions { code }
      type { value }
    }
  }
`;

type EnebaProductResponse = {
  S_product: {
    name: string;
    drm: { slug: string } | null;
    regions: { code: string }[];
    type: { value: string } | null;
  } | null;
};

type SyncOptions = {
  confirmRegion?: boolean;
};

export async function syncNewProductToEneba(
  productId: string,
  options: SyncOptions = {},
) {
  if (process.env.ENEBA_ENV !== "sandbox") {
    throw new Error("Sandbox only");
  }

  await connectDB();

  const product = await ProductModel.findById(productId);

  if (!product) {
    throw new Error("Product not found");
  }

  if (!product.eneba?.syncEnabled) {
    return { status: "unpublished" };
  }

  // Nunca criar outro anúncio se já existe uma
  // operação iniciada ou um anúncio associado.
  if (
    product.eneba.auctionId ||
    product.eneba.actionId ||
    product.eneba.status !== "pending"
  ) {
    return { status: product.eneba.status };
  }

  if (!product.eneba.productId) {
    return {
      status: "pending",
      reason: "No Eneba catalog product selected",
    };
  }

  if (product.source !== "manual" || product.status !== "active") {
    return {
      status: "pending",
      reason: "Product is not ready",
    };
  }

  // Revalidar no servidor, nunca confiar somente
  // no produto selecionado pelo frontend.
  const response = await enebaGraphQL<EnebaProductResponse>(GET_PRODUCT, {
    productId: product.eneba.productId,
  });

  const remote = response.S_product;

  if (!remote) {
    return {
      status: "pending",
      reason: "Product not found in Eneba",
    };
  }

  const nameMatches =
    normalizeValue(product.name) === normalizeValue(remote.name);

  const platformMatches = getPlatformMatch(
    product.platform,
    remote.drm?.slug ?? null,
  );

  const regionStatus = getRegionMatch(
    {
      regionPreset: product.regionPreset,
      includedCountries: product.includedCountries,
      excludedCountries: product.excludedCountries,
    },
    remote.regions?.map((r) => r.code) ?? [],
  );

  const productTypeMatches =
    normalizeValue(remote.type?.value ?? "") === "game";

  // Nome, plataforma e tipo precisam corresponder.
  if (!nameMatches || !platformMatches || !productTypeMatches) {
    return {
      status: "pending",
      reason: "Game, edition, platform or product type mismatch",
      match: {
        nameMatches,
        platformMatches,
        productTypeMatches,
        regionStatus,
        localType: product.type,
        remoteType: remote.type?.value ?? null,
      },
    };
  }

  // Região incompatível.
  if (regionStatus === "mismatch") {
    return {
      status: "pending",
      reason: "Incompatible region",
    };
  }

  // Apenas regiões que exigem revisão pedem confirmação.
  if (regionStatus === "review" && options.confirmRegion !== true) {
    return {
      status: "pending",
      reason: "Region confirmation required",
    };
  }

  // Se regionStatus === "match", a função prossegue
  // automaticamente para a verificação do estoque
  // e a criação do anúncio.

  const stock = await ProductKeyModel.countDocuments({
    productId: product._id,
    status: "available",
  });

  if (stock < 1) {
    return {
      status: "pending",
      reason: "No available keys",
    };
  }

  // Bloqueio atômico: impede duas chamadas simultâneas
  // de iniciarem duas criações para o mesmo produto.
  const claimed = await ProductModel.findOneAndUpdate(
    {
      _id: product._id,
      "eneba.syncEnabled": true,
      "eneba.status": "pending",
      "eneba.auctionId": null,
      "eneba.actionId": null,
    },
    {
      $set: {
        "eneba.status": "creating",
      },
    },
    { new: true },
  );

  if (!claimed) {
    return {
      status: "pending",
      reason: "Synchronization already claimed",
    };
  }

  try {
    const result = await createEnebaAuction({
      enebaProductId: product.eneba.productId,
      price: product.salePrice,
      stock,
    });

    await ProductModel.updateOne(
      {
        _id: product._id,
        "eneba.status": "creating",
      },
      {
        $set: {
          "eneba.auctionId": result.auctionId,
          "eneba.actionId": result.actionId,
        },
      },
    );

    return {
      status: "creating",
      auctionId: result.auctionId,
      actionId: result.actionId,
    };
  } catch {
    // A chamada pode ter chegado à Eneba antes de
    // uma falha de rede. Não tentar criar novamente
    // sem reconciliar o resultado remoto.
    await ProductModel.updateOne(
      {
        _id: product._id,
        "eneba.status": "creating",
      },
      {
        $set: {
          "eneba.status": "needs_review",
        },
      },
    ).catch(() => undefined);

    console.error("Eneba auction creation failed");

    return {
      status: "needs_review",
      reason: "Verify remote auction before retrying",
    };
  }
}
