import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { localMongoUri, nonProductionDatabase } from "../src/lib/databaseScope.ts";

const env = process.env;
const origin = "http://127.0.0.1:3100";
const auctionId = "00000000-0000-4000-8000-000000000001";
const secret = () => randomBytes(32).toString("base64");

function initialize() {
  // Não copiar credenciais comerciais ou substituir segredos de uma instalação anterior.
  const values = {
    MONGODB_URI: localMongoUri, BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: secret(), ADMIN_USER_IDS: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "",
    KEYS_ENCRYPTION_SECRET: secret(), KEYS_FINGERPRINT_SECRET: secret(),
    STRIPE_LIVE_ENABLED: "false", STRIPE_WEBHOOK_SECRET: "whsec_" + secret(),
    ENEBA_ENV: "sandbox", ENEBA_AUTH_ID: "local-only", ENEBA_AUTH_SECRET: "", ENEBA_CLIENT_ID: "",
    ENEBA_CALLBACK_TOKEN: secret(), ENEBA_CALLBACKS_ENABLED: "true",
    ENEBA_STOCK_SYNC_ENABLED: "false", ENEBA_ALLOW_SANDBOX_CREATION: "false",
  };
  writeFileSync(new URL("../.env.development.local", import.meta.url),
    Object.entries(values).map(([key, value]) => key + "=" + value + "\n").join(""),
    { flag: "wx", mode: 0o600 });
  console.log("Configuração local criada. Usar apenas chaves Stripe de teste e o segredo do listener local.");
}

async function seed() {
  const { load } = await import("./stagingCatalog.ts");
  const { client, connectDB } = load("../src/lib/mongodb");
  const { ProductModel } = load("../src/models/product");
  const { ProductKeyModel } = load("../src/models/productKey");
  const { InventoryReservationModel } = load("../src/models/inventoryReservation");
  const { OrderModel } = load("../src/models/order");
  const { insertProductKeys } = load("../src/lib/inventory/addKey");
  const { inventoryTransaction } = load("../src/lib/inventory/reservations");
  const { accountRef } = load("../src/lib/eneba/account");
  try {
    const db = await connectDB();
    const hello = await db.command({ hello: 1 });
    assert(hello.isWritablePrimary && hello.setName === "rs0" && db.databaseName === "neonkeys-local");
    await Promise.all([ProductModel, ProductKeyModel, InventoryReservationModel, OrderModel].map(m => m.init()));
    await inventoryTransaction(async session => {
      for (const [slug, name, count] of [
        ["test-local-shared", "[TEST] Shared", 6], ["test-local-extra", "[TEST] Extra", 2],
      ]) {
        const previous = await ProductModel.findOne({ slug }).session(session);
        if (previous) {
          assert(previous.name === name && previous.eneba.auctionId === (count === 6 ? auctionId : null));
          continue;
        }
        const [product] = await ProductModel.create([{
          name, slug, type: "Game", source: "manual", platform: "Steam", salePrice: 1,
          description: "Inventário fictício local", image: "/Logo-Neon.svg", region: "GLOBAL", status: "active",
          ...(count === 6 && { eneba: { environment: "sandbox", accountRef: accountRef("sandbox", "local-only"),
            productId: randomUUID(), auctionId, status: "published", syncEnabled: true } }),
        }], { session });
        await insertProductKeys(String(product._id),
          Array.from({ length: count }, () => "TEST-LOCAL-" + randomUUID()), session);
      }
    });
    console.log("Jogos locais preparados. Jogos existentes não foram reabastecidos.");
  } finally {
    await client.close();
  }
}

async function callbacks() {
  assert(env.ENEBA_CALLBACK_TOKEN?.length >= 32 && env.ENEBA_CALLBACKS_ENABLED === "true");
  const provide = process.argv[3] === "--provide";
  const orderId = randomUUID();
  const post = async action => {
    const response = await fetch(origin + "/api/eneba/declared-stock", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(60000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.ENEBA_CALLBACK_TOKEN },
      body: JSON.stringify({ action, orderId, ...(action === "RESERVE" && {
        auctions: [{ auctionId, keyCount: 1, price: { amount: 100, currency: "EUR" } }],
      }) }),
    });
    assert.equal(response.status, 200);
    if (action === "CANCEL") return response.text();
    const body = await response.json();
    assert(body.orderId === orderId && body.action === action && body.success === true);
    return body;
  };
  console.log("Pedido local", orderId);
  try {
    await post("RESERVE");
    await post("RESERVE");
    if (provide) {
      const first = await post("PROVIDE");
      assert(first.auctions[0].keys.length === 1 && first.auctions[0].keys[0].value.startsWith("TEST-LOCAL-"));
      assert.deepEqual(await post("PROVIDE"), first);
    }
  } finally {
    assert.equal(await post("CANCEL"), "");
    assert.equal(await post("CANCEL"), "");
  }
  console.log(provide ? "Entrega repetida e cancelamento tardio verificados." : "Reserva e cancelamento repetidos.");
}

async function main() {
  assert(!env.VERCEL && !env.VERCEL_ENV && !env.CI);
  if (process.argv[2] === "init") return initialize();
  if (process.argv[2] === "check") {
    const { default: next } = await import("@next/env");
    next.loadEnvConfig(process.cwd(), true);
    assert(env.MONGODB_URI === localMongoUri && nonProductionDatabase().database === "neonkeys-local");
    assert(env.BETTER_AUTH_URL === origin && env.STRIPE_LIVE_ENABLED === "false");
    assert(!env.STRIPE_SECRET_KEY || env.STRIPE_SECRET_KEY.startsWith("sk_test_"));
    assert(!env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY.startsWith("pk_test_"));
    return;
  }
  assert(env.MONGODB_URI === localMongoUri && nonProductionDatabase().database === "neonkeys-local");
  if (process.argv[2] === "register" && process.argv[4] === "--confirm-sandbox") {
    const tunnel = process.argv[3];
    assert(/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(tunnel));
    const file = readFileSync(".neon-keys-pilots/sandbox-verification.txt");
    assert(file.length && !file.equals(readFileSync("public/eneba-verification.txt")));
    const response = await fetch(tunnel + "/eneba-verification.txt", {
      redirect: "error", signal: AbortSignal.timeout(10000),
    });
    assert(response.ok && file.equals(Buffer.from(await response.arrayBuffer())));
    const { load } = await import("./stagingCatalog.ts");
    const { registerSandboxCallbacks } = load("../src/lib/eneba/declaration");
    console.log(await registerSandboxCallbacks(tunnel));
    return;
  }
  assert(env.ENEBA_AUTH_ID === "local-only" && !env.ENEBA_AUTH_SECRET && env.STRIPE_LIVE_ENABLED === "false");
  assert(env.ENEBA_STOCK_SYNC_ENABLED === "false" && env.ENEBA_ALLOW_SANDBOX_CREATION === "false");
  if (process.argv[2] === "seed") return seed();
  if (process.argv[2] === "callbacks") return callbacks();
  throw new Error();
}

main().catch(error => {
  console.error(error.code === "EEXIST" ? "Configuração local já existente. Preservada." :
    "Ensaio local interrompido. Verificar configuração, Docker e stock.", error.name,
    error.stack?.match(/local-inventory.mjs:\d+/)?.[0] ?? "");
  process.exitCode = 1;
});
