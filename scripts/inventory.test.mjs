import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";
import { runInNewContext } from "node:vm";
import { createJiti } from "jiti";
import { ObjectId } from "mongodb";
import sift from "sift";
import ts from "typescript";

// Executa o serviço real com coleções em memória. Não simula os bloqueios
// do MongoDB, que são cobertos pelo ensaio opt-in em testInventory.ts.
let keys, reservations, input, failRead;

function update(doc, change) {
  Object.assign(doc, change.$set);
  for (const field of Object.keys(change.$unset ?? {})) delete doc[field];
}

const session = {
  async withTransaction(work) {
    const savedKeys = keys.map((doc) => ({ ...doc }));
    const savedReservations = reservations.map((doc) => ({ ...doc }));
    try {
      return await work(this);
    } catch (error) {
      keys = savedKeys;
      reservations = savedReservations;
      throw error;
    }
  },
  async endSession() {},
};

const ProductKeyModel = {
  startSession: async () => session,
  async findOneAndUpdate(filter, change) {
    const key = keys.find(sift(filter));
    if (key) update(key, change);
    return key;
  },
  async updateMany(filter, change) {
    const found = keys.filter(sift(filter));
    for (const key of found) update(key, change);
    return { matchedCount: found.length };
  },
  find(filter) {
    return { select: () => keys.filter(sift(filter)).reverse() };
  },
};

const InventoryReservationModel = {
  async init() {},
  async create([data]) {
    const doc = { ...data, _id: new ObjectId(), async save() {} };
    reservations.push(doc);
    return [doc];
  },
  findOne(filter) {
    return { session: () => reservations.find(sift(filter)) };
  },
  find(filter) {
    let rows = reservations.filter(sift(filter));
    return {
      sort() { rows.sort((a, b) => a.expiresAt - b.expiresAt); return this; },
      limit(size) { rows = rows.slice(0, size); return this; },
      select() { return this; },
      lean() { return rows.map(({ _id }) => ({ _id })); },
    };
  },
};

const load = createJiti(import.meta.url, {
  tryNative: false,
  tsconfigPaths: true,
  virtualModules: {
    "server-only": {},
    "@/src/lib/mongodb": { connectDB: async () => {} },
    "@/src/models/product": { ProductModel: { exists: () => ({ session: () => true }) } },
    "@/src/models/productKey": { ProductKeyModel },
    "@/src/models/inventoryReservation": { InventoryReservationModel },
    "./encryption": {
      decryptKey(value) {
        if (failRead) throw new Error("Read failure");
        return value;
      },
    },
  },
});

const {
  reserveKeys, deliverKeys, releaseKeys, recoverExpiredReservations, ReservationExpiredError,
} = load("../src/lib/inventory/reservations.ts");
const { reserveKey } = load("../src/lib/inventory/reserveKey.ts");

function syntheticKey(productId, number) {
  return { _id: new ObjectId(), productId: new ObjectId(productId),
    status: "available", encryptedKey: "synthetic-" + number };
}

beforeEach(() => {
  input = {
    productId: new ObjectId().toString(),
    referenceId: "line-1",
    source: "neonkeys",
    quantity: 1,
    expiresAt: new Date(Date.now() + 60_000),
  };
  failRead = false;
  reservations = [];
  keys = [syntheticKey(input.productId, 1)];
});

function expire(index = 0) {
  reservations[index].expiresAt = new Date(0);
}

test("replay mantém IDs e prazo, referências incompatíveis falham", async () => {
  const first = await reserveKeys(input);
  const retry = await reserveKeys({ ...input, expiresAt: new Date(Date.now() + 120_000) });
  assert.deepEqual(retry, first);
  assert.equal(reservations[0].expiresAt, input.expiresAt);
  await assert.rejects(reserveKeys({ ...input, quantity: 2 }), /conflict/);
  await assert.rejects(reserveKeys({ ...input, productId: new ObjectId().toString() }), /conflict/);
});

test("prazo inválido ou passado não cria reservas", async () => {
  for (const expiresAt of [new Date(0), new Date(NaN)]) {
    await assert.rejects(reserveKeys({ ...input, expiresAt }), /expiration/);
  }
  assert.equal(reservations.length, 0);
});

test("stock insuficiente reverte todas as unidades", async () => {
  await assert.rejects(reserveKeys({ ...input, quantity: 2 }), /Out of stock/);
  assert.equal(keys[0].status, "available");
  assert.equal(reservations.length, 0);
});

test("cancelamentos repetidos não libertam uma nova atribuição", async () => {
  await reserveKeys(input);
  await releaseKeys(input);
  const other = { ...input, referenceId: "other" };
  await reserveKeys(other);
  await releaseKeys(input);
  assert.equal((await reserveKeys(input)).releaseReason, "cancelled");
  await assert.rejects(deliverKeys(input), /released/);
  assert.equal(keys[0].status, "reserved");
  assert.equal((await deliverKeys(other)).keys.length, 1);
});

test("repetição expirada liberta o stock sem renovar a referência", async () => {
  await reserveKeys(input);
  expire();
  const result = await reserveKeys(input);
  assert.equal(result.status, "released");
  assert.equal(result.releaseReason, "expired");
  assert.equal(keys[0].status, "available");
  assert.equal(keys[0].reservationItemId, undefined);
  await assert.rejects(reserveKey({ ...input, reservationItemId: input.referenceId }), ReservationExpiredError);
});

test("entrega tardia confirma a libertação antes de devolver o erro", async () => {
  await reserveKeys(input);
  expire();
  await assert.rejects(deliverKeys(input), ReservationExpiredError);
  assert.equal(keys[0].status, "available");
  await reserveKeys({ ...input, referenceId: "late-replacement" });
  await assert.rejects(deliverKeys(input), ReservationExpiredError);
  assert.equal(keys[0].status, "reserved");
});

test("falha após commit permite reler as mesmas chaves na ordem original", async () => {
  keys.push(syntheticKey(input.productId, 2));
  await reserveKeys({ ...input, quantity: 2 });
  failRead = true;
  await assert.rejects(deliverKeys(input), /Read failure/);
  assert.equal(reservations[0].status, "delivered");
  expire();
  failRead = false;
  const delivery = await deliverKeys(input);
  assert.deepEqual(delivery.keys, ["synthetic-1", "synthetic-2"]);
  assert.deepEqual(await deliverKeys(input), delivery);
  await assert.rejects(releaseKeys(input), /cannot be released/);
  assert.equal((await recoverExpiredReservations(input)).released, 0);
});

test("Eneba recupera stock abandonado pela loja sem reutilizar a referência da loja", async () => {
  await reserveKeys(input);
  expire();
  const other = { ...input, source: "eneba" };
  assert.equal((await reserveKeys(other)).status, "reserved");
  assert.equal(reservations[0].releaseReason, "expired");
  assert.equal(keys[0].reservationSource, "eneba");
  await assert.rejects(deliverKeys(input), ReservationExpiredError);
  const delivery = await deliverKeys(other);
  assert.deepEqual(await deliverKeys(other), delivery);
});

test("lotes limitados, repetíveis e restritos ao produto", async () => {
  const other = { ...input, productId: new ObjectId().toString(), referenceId: "other" };
  keys.push(syntheticKey(other.productId, 2), syntheticKey(input.productId, 3));
  await reserveKeys(input);
  await reserveKeys(other);
  await reserveKeys({ ...input, referenceId: "another" });
  expire(0);
  expire(1);
  expire(2);
  assert.equal((await recoverExpiredReservations({ ...input, limit: 1 })).released, 1);
  assert.equal((await recoverExpiredReservations(input)).released, 1);
  assert.equal((await recoverExpiredReservations(input)).released, 0);
  assert.equal(keys[1].status, "reserved");
  await assert.rejects(recoverExpiredReservations({ productId: "invalid" }), /product ID/);
});

test("propriedade inconsistente aborta a entrega e a libertação de todo o lote", async () => {
  keys.push(syntheticKey(input.productId, 2));
  await reserveKeys({ ...input, quantity: 2 });
  keys[1].reservationItemId = "foreign:1";
  await assert.rejects(deliverKeys(input), /mismatch/);
  await assert.rejects(releaseKeys(input), /mismatch/);
  expire();
  assert.equal((await recoverExpiredReservations(input)).failed, 1);
  assert.ok(keys.every((key) => key.status === "reserved"));
  assert.equal(reservations[0].status, "reserved");
});

test("conflito de índice único revalida o prazo da reserva vencedora", async (t) => {
  await reserveKeys(input);
  expire();
  // A primeira leitura não viu o commit concorrente, a segunda já o vê.
  t.mock.method(InventoryReservationModel, "findOne", () => ({ session: () => null }), { times: 1 });
  t.mock.method(InventoryReservationModel, "create", async () => {
    throw Object.assign(new Error("duplicate"), { code: 11000 });
  });
  assert.equal((await reserveKeys(input)).releaseReason, "expired");
  assert.equal(keys[0].status, "available");
});

test("recuperação revalida os candidatos após outro processo os libertar", async (t) => {
  await reserveKeys(input);
  expire();
  const start = ProductKeyModel.startSession;
  t.mock.method(ProductKeyModel, "startSession", async () => {
    reservations[0].status = "released";
    keys[0].reservationItemId = "other:0";
    return start();
  });
  const result = await recoverExpiredReservations(input);
  assert.deepEqual(result, { scanned: 1, released: 0, failed: 0 });
  assert.equal(keys[0].reservationItemId, "other:0");
});

test("expiração no instante limite bloqueia a entrega", async (t) => {
  await reserveKeys(input);
  t.mock.timers.enable({ apis: ["Date"], now: input.expiresAt.getTime() });
  await assert.rejects(deliverKeys(input), ReservationExpiredError);
  assert.equal(reservations[0].releaseReason, "expired");
});

test("entrega imediatamente antes do limite não pode ser recuperada após o prazo", async (t) => {
  await reserveKeys(input);
  t.mock.timers.enable({ apis: ["Date"], now: input.expiresAt.getTime() - 1 });
  const original = await deliverKeys(input);
  t.mock.timers.tick(2);
  assert.equal((await recoverExpiredReservations(input)).released, 0);
  assert.deepEqual(await deliverKeys(input), original);
});

// Isolar as variáveis das rotas e os serviços externos sem carregar o .env.
function route(path, env, modules) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  const require = createRequire(import.meta.url);
  runInNewContext(outputText, {
    exports, Response, Date, Error, process: { env },
    require(id) {
      if (id === "node:crypto" || id === "zod") return require(id);
      assert(Object.hasOwn(modules, id), "Unexpected route dependency");
      return modules[id];
    },
  });
  return exports;
}

test("cron bloqueia staging e pedidos não autorizados, comunica falhas parciais", async () => {
  const env = { VERCEL_ENV: "preview", CRON_SECRET: randomUUID() };
  let calls = 0;
  const { GET } = route("../app/api/cron/inventory/expire/route.ts", env, {
    "@/src/lib/inventory/reservations": {
      recoverExpiredReservations: async () => ({ scanned: 1, failed: calls++ }),
    },
  });
  const endpoint = "https://example.invalid/";
  const auth = new Request(endpoint, { headers: { authorization: "Bearer " + env.CRON_SECRET } });
  assert.equal((await GET(auth)).status, 404);
  env.VERCEL_ENV = "production";
  assert.equal((await GET(new Request(endpoint))).status, 401);
  assert.equal(calls, 0);
  assert.equal((await GET(auth)).status, 200);
  assert.equal((await GET(auth)).status, 503);
  delete env.CRON_SECRET;
  assert.equal((await GET(auth)).status, 404);
  assert.equal(calls, 2);
});

test("callbacks Eneba simulados mantêm RESERVE, PROVIDE e CANCEL idempotentes", async () => {
  const env = { ENEBA_CALLBACK_TOKEN: randomUUID() };
  const auctionId = randomUUID();
  const { POST } = route("../app/api/eneba/declared-stock/route.ts", env, {
    "next/server": { NextResponse: Response },
    "@/src/lib/mongodb": { connectDB: async () => {} },
    "@/src/lib/inventory/reservations": { reserveKeys, deliverKeys, releaseKeys },
    "@/src/models/inventoryReservation": {
      InventoryReservationModel: { findOne: (filter) => reservations.find(sift(filter)) },
    },
    "@/src/models/product": {
      ProductModel: {
        findOne: () => ({ select: () => ({ _id: input.productId }) }),
        findById: () => ({ select: () => ({ eneba: { auctionId } }) }),
      },
    },
  });
  const send = (action, orderId, originalOrderId = null) => POST(new Request("https://example.invalid/", {
    method: "POST",
    headers: { authorization: "Bearer " + env.ENEBA_CALLBACK_TOKEN },
    body: JSON.stringify({
      action, orderId, originalOrderId,
      auctions: [{ auctionId, keyCount: 1, price: { amount: 100, currency: "EUR" } }],
    }),
  }));
  const expired = randomUUID();
  assert.equal((await (await send("RESERVE", expired)).json()).success, true);
  expire();
  assert.equal((await (await send("RESERVE", randomUUID(), expired)).json()).success, false);
  assert.equal((await send("PROVIDE", expired)).status, 503);
  const cancelled = randomUUID();
  await send("RESERVE", cancelled);
  for (let i = 0; i < 2; i++) {
    const response = await send("CANCEL", cancelled);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "");
  }
  assert.equal(keys[0].status, "available");
  const paid = randomUUID();
  await send("RESERVE", paid);
  const delivery = await (await send("PROVIDE", paid)).json();
  assert.equal(delivery.success, true);
  assert.equal(delivery.auctions[0].auctionId, auctionId);
  const replay = await (await send("PROVIDE", randomUUID(), paid)).json();
  assert.deepEqual(replay.auctions, delivery.auctions);
  assert.equal((await send("CANCEL", paid)).status, 200);
  assert.equal(keys[0].status, "delivered");
});
