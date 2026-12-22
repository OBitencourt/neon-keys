// Diagnóstico de leitura. Não carregar os modelos Mongoose (autoCreate/autoIndex).
import { createRequire } from "node:module";
import { createJiti } from "jiti";
import { MongoClient } from "mongodb";
import { getStagingUri } from "./testDatabase.mjs";

type Mapping = {
  name: string;
  salePrice: number;
  eneba: { environment?: string; productId?: string; auctionId?: string; actionId?: string; status: string };
};

async function readMappings() {
  const load = createJiti(import.meta.url);
  const { accountRef }: typeof import("../src/lib/eneba/account") = load("../src/lib/eneba/account");
  const account = accountRef("sandbox", process.env.ENEBA_AUTH_ID);
  if (!account) throw new Error("Missing sandbox configuration");
  const client = new MongoClient(getStagingUri(), { serverSelectionTimeoutMS: 8000 });
  try {
    return await client.db().collection<Mapping>("products").find({
      $or: [
        { "eneba.environment": "sandbox", "eneba.accountRef": account },
        // Apenas para leitura das duas referências históricas da staging.
        { "eneba.environment": null, "eneba.accountRef": null, "eneba.syncEnabled": true },
      ],
    }, { projection: {
      _id: 0, name: 1, salePrice: 1, "eneba.productId": 1,
      "eneba.environment": 1, "eneba.auctionId": 1, "eneba.actionId": 1, "eneba.status": 1,
    } }).toArray();
  } finally {
    await client.close();
  }
}

async function main() {
  if (process.env.ENEBA_ENV !== "sandbox" || process.env.VERCEL_ENV === "production") {
    throw new Error("Sandbox required");
  }
  const load = createJiti(import.meta.url, {
    tryNative: false, tsconfigPaths: true,
    virtualModules: { "server-only": createRequire(import.meta.url)("server-only") },
  });
  const { sellerStock, auctionAction }: typeof import("../src/lib/eneba/stock") =
    load("../src/lib/eneba/stock");
  const { enebaGraphQL }: typeof import("../src/lib/eneba/client") =
    load("../src/lib/eneba/client");

  const mappings = await readMappings();
  console.log("Sandbox mappings", mappings.length);

  const ids = new Set<string>();
  let after: string | undefined;
  do {
    const { auctions, next } = await sellerStock({ after });
    for (const auction of auctions) {
      if (ids.has(auction.id)) throw new Error("Duplicate auction in pagination");
      ids.add(auction.id);
      console.log("S_stock", auction.status, { enabled: auction.enabled, blocked: auction.blocked });
    }
    if (next && ids.size >= 10000) throw new Error("S_stock limit");
    if (next && !auctions.length) throw new Error("Empty page");
    after = next ?? undefined;
  } while (after);
  console.log("Total S_stock", ids.size);

  for (const { eneba, name, salePrice } of mappings) {
    // Uma referência histórica sem origem não deve ser enviada à API por engano.
    if (!eneba.environment) {
      console.log("Legacy reference present in Sandbox listing", Boolean(eneba.auctionId && ids.has(eneba.auctionId)));
      continue;
    }
    if (eneba.actionId) console.log(name, "A_action", await auctionAction(eneba.actionId));
    if (!eneba.auctionId) continue;
    const { auctions } = await sellerStock({ stockId: eneba.auctionId });
    const auction = auctions.find((item) => item.id === eneba.auctionId);
    console.log(name, {
      listed: ids.has(eneba.auctionId),
      foundById: Boolean(auction),
      sameProduct: auction?.product.id === eneba.productId,
      samePrice: auction?.price.currency === "EUR" && auction.price.amount === Math.round(salePrice * 100),
    });
  }
  console.log(await enebaGraphQL("query { P_apiCallbacks { type } }"));
  const { __schema } = await enebaGraphQL<{
    __schema: Record<string, { fields: { name: string }[] }>;
  }>("query { __schema { queryType { fields { name } } mutationType { fields { name } } } }");
  const operations = Object.values(__schema).flatMap(({ fields }) => fields.map(({ name }) => name));
  console.table(["S_products", "S_stock", "S_createAuction", "S_updateAuction", "A_action",
    "P_apiCallbacks", "P_declaredStockResult", "P_triggerCallback", "P_enableDeclaredStock"]
    .map((name) => ({ name, present: operations.includes(name) })));
}

main().catch((error) => {
  const status = error instanceof Error ? error.message.match(/HTTP \d{3}/)?.[0] : null;
  console.error("Diagnóstico incompleto.", error instanceof Error ? error.name : "", status ?? "Verificar ambiente, ligação e schema.");
  process.exitCode = 1;
});
