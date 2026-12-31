import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeEach, test } from "node:test";
import { runInNewContext } from "node:vm";
import { createJiti } from "jiti";
import { ObjectId } from "mongodb";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sift from "sift";
import ts from "typescript";
import Stripe from "stripe";
import { getStagingUri } from "./testDatabase.mjs";

// Executa o serviço real com coleções em memória. Não simula os bloqueios
// do MongoDB, que são cobertos pelo ensaio opt-in em testInventory.ts.
let keys, reservations, input, failRead, orders, products;

function update(doc, change) {
  for (const [field, value] of Object.entries(change.$set ?? {})) {
    if (field === "items.$[].fulfillment.status") {
      doc.items = doc.items.map((item) => ({ ...item, fulfillment: { status: value } }));
    } else {
      doc[field] = value;
    }
  }
  for (const field of Object.keys(change.$unset ?? {})) delete doc[field];
}

let receipts, queueChanges, gate = Promise.resolve();
const fakeDb = {
  collection(name) {
    assert.equal(name, "enebaorders");
    return {
      async findOne({ _id }) { return receipts.find(d => d._id === _id); },
      async insertOne(entry, options) {
        assert.equal(options.session, session);
        if (receipts.some(d => d._id === entry._id)) throw duplicate();
        receipts.push(entry);
      },
      async updateOne({ _id }, change) { update(receipts.find(d => d._id === _id), change); },
    };
  },
};
const session = {
  async withTransaction(work) {
    // Serializar o simulador de transações. Não reproduz os bloqueios do Atlas.
    const previous = gate;
    let unlock;
    gate = new Promise(resolve => { unlock = resolve; });
    await previous;
    const savedReceipts = receipts.map(doc => ({ ...doc }));
    const savedChanges = [...queueChanges];
    const savedProducts = products.map((doc) => ({ ...doc }));
    const savedOrders = orders.map((doc) => ({ ...doc }));
    const savedKeys = keys.map((doc) => ({ ...doc }));
    const savedReservations = reservations.map((doc) => ({ ...doc }));
    try {
      return await work(this);
    } catch (error) {
      receipts = savedReceipts;
      queueChanges = savedChanges;
      products = savedProducts;
      orders = savedOrders;
      keys = savedKeys;
      reservations = savedReservations;
      throw error;
    } finally { unlock(); }
  },
  async endSession() {},
};

const ProductKeyModel = {
  countDocuments(filter) { return { session: () => keys.filter(sift(filter)).length }; },
  async insertMany(rows, options) {
    assert.equal(options.session, session);
    for (const row of rows) {
      if (keys.some((key) => key.fingerprint === row.fingerprint)) throw duplicate();
      keys.push({ ...row, _id: new ObjectId() });
    }
  },
  async init() {},
  async aggregate([{ $match }]) {
    const rows = new Map();
    for (const key of keys.filter(sift($match))) {
      const id = String(key.productId);
      rows.set(id, (rows.get(id) ?? 0) + 1);
    }
    return [...rows].map(([_id, quantity]) => ({ _id, quantity }));
  },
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
    const doc = { _id: new ObjectId(), ...data, async save() {} };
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

const duplicate = () => Object.assign(new Error("duplicate"), { code: 11000 });
const OrderModel = {
  async init() {},
  async create([data]) {
    if (orders.some((item) => item.attemptId === data.attemptId)) throw duplicate();
    const order = { ...data, createdAt: new Date() };
    orders.push(order);
    return [{ toObject: () => ({ ...order }) }];
  },
  findOne(filter) {
    if (typeof filter._id === "string") filter._id = new ObjectId(filter._id);
    return { lean: () => orders.find(sift(filter)) };
  },
  find(filter) {
    const rows = orders.filter(sift(filter));
    return { sort: () => ({
      limit: (size) => ({ lean: () => rows.slice(0, size) }),
      select: () => ({ lean: () => rows }),
    }) };
  },
  findOneAndUpdate(filter, change) {
    const order = orders.find(sift(filter));
    if (order) update(order, change);
    return { lean: () => order ? { ...order } : null };
  },
  async updateOne(filter, change) {
    const order = orders.find(sift(filter));
    const id = change.$set?.stripePaymentIntentId;
    if (id && orders.some((item) => item !== order && item.stripePaymentIntentId === id)) throw duplicate();
    if (order) update(order, change);
    return { matchedCount: order ? 1 : 0 };
  },
};

const ProductModel = {
  async updateOne(filter, change, options) {
    assert.equal(options.session, session);
    assert.equal(change.$inc["eneba.stockSync.revision"], 1);
    assert.equal(change.$set["eneba.stockSync.pending"], true);
    queueChanges.push(String(filter._id));
  },
  async create([row], options) {
    assert.equal(options.session, session);
    const game = { ...row, _id: new ObjectId() };
    products.push(game);
    return [game];
  },
  exists: () => ({ session: () => true }),
  find(filter) {
    const rows = products.filter(sift(filter));
    const query = { select: () => query, session: () => query, sort: () => query, lean: () => rows };
    return query;
  },
};

const load = createJiti(import.meta.url, {
  tryNative: false,
  jsx: { runtime: "automatic" },
  fsCache: false,
  tsconfigPaths: true,
  virtualModules: {
    "server-only": {},
    "@/src/lib/mongodb": { db: fakeDb, connectDB: async () => fakeDb },
    "@/src/models/product": { ProductModel },
    "@/src/models/order": { OrderModel },
    "@/src/models/productKey": { ProductKeyModel },
    "@/src/models/inventoryReservation": { InventoryReservationModel },
    "@/src/lib/admin/acess": { getAdminAccess: async () => ({ isAdmin: true }) },
    "./encryption": {
      encryptKey: () => randomUUID(),
      getKeyFingerprint: (value) => "mock-" + value,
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
const sellerAccount = load("../src/lib/eneba/account.ts");
const scope = load("../src/lib/databaseScope.ts");
const sandboxSeller = { environment: "sandbox", accountRef: sellerAccount.accountRef("sandbox", "synthetic") };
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
  receipts = [];
  queueChanges = [];
  orders = [];
  products = [];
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
function route(path, env, modules, globals = {}) {
  const { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  const require = createRequire(import.meta.url);
  runInNewContext(outputText, {
    ...globals, exports, Response, Uint8Array, Date, Error, URL, process: { env },
    require(id) {
      if (id === "@/src/lib/databaseScope" || id === "../databaseScope" || id === "./databaseScope") return scope;
      if (id === "node:crypto" || id === "node:net" || id === "zod" || id === "mongoose") return modules[id] ?? require(id);
      assert(Object.hasOwn(modules, id), "Unexpected route dependency");
      return modules[id];
    },
  });
  return exports;
}

test("cron bloqueia Preview e pedidos não autorizados, comunica falhas parciais", async () => {
  const env = { VERCEL_ENV: "preview", CRON_SECRET: randomUUID() };
  let calls = 0;
  const { GET } = route("../app/api/cron/inventory/expire/route.ts", env, {
    "@/src/lib/eneba/stockQueue": { processStockQueue: () => assert.fail() },
    "@/src/lib/payments/stripe": { livePayments: () => true },
    "@/src/lib/payments/paymentIntent": { reconcilePaymentBatch: async () => ({ scanned: 0, failed: 0 }) },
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
  const env = { ENEBA_ENV: "sandbox", ENEBA_AUTH_ID: "synthetic", ENEBA_CALLBACKS_ENABLED: "true", ENEBA_CALLBACK_TOKEN: randomUUID() };
  const auctionId = randomUUID();
  const { POST } = route("../app/api/eneba/declared-stock/route.ts", env, {
    "@/src/lib/eneba/account": sellerAccount,
    "next/server": { NextResponse: Response },
    "@/src/lib/eneba/callbacks": load("../src/lib/eneba/callbacks.ts"),
  });
  products.push({ _id: new ObjectId(input.productId), source: "manual", type: "Game", status: "active",
    salePrice: 1, eneba: { ...sandboxSeller, auctionId, status: "published", syncEnabled: true } });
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

const orderService = load("../src/lib/payments/orders.ts");
const history = load("../src/lib/payments/history.ts");
const { filterOrders } = load("../src/components/orders/filterOrders.ts");
const inventory = load("../src/lib/inventory/reservations.ts");

function paymentFixture() {
  const productId = input.productId;
  products.push({ _id: productId, source: "manual", type: "Game", status: "active",
    name: "Synthetic", platform: "PC", salePrice: 10.01 });
  const start = { attemptId: randomUUID(), items: [{ productId, quantity: 1 }] };
  const person = { id: randomUUID(), email: "buyer@example.invalid" };
  const intents = new Map();
  const calls = [];
  const paymentIntents = {
    async create(params, { idempotencyKey }) {
      calls.push(idempotencyKey);
      if (!intents.has(idempotencyKey)) {
        intents.set(idempotencyKey, { ...params, livemode: false, id: "pi_" + randomUUID(), object: "payment_intent", amount_received: 0,
          payment_method_types: ["card", "mb_way", "revolut_pay", "link"],
          client_secret: randomUUID(), status: "requires_payment_method" });
      }
      return intents.get(idempotencyKey);
    },
    async retrieve(id) {
      return [...intents.values()].find((item) => item.id === id);
    },
    async cancel(id) {
      const current = await paymentIntents.retrieve(id);
      current.status = "canceled";
      return current;
    },
  };
  const env = { STRIPE_WEBHOOK_SECRET: randomUUID() };
  const sdk = { paymentIntents, webhooks: Stripe.webhooks };
  const payments = route("../src/lib/payments/paymentIntent.ts", env, {
    "server-only": {},
    "@/src/lib/mongodb": { connectDB: async () => {} },
    "@/src/models/order": { OrderModel },
    "@/src/lib/inventory/reservations": inventory,
    "./orders": orderService,
    "./stripe": { paymentStripe: () => sdk, livePayments: () => false },
  });
  async function send(body = start, user = person) {
    const { POST } = route("../app/api/checkout/payment-intent/route.ts", {}, {
      "@/src/lib/auth": { auth: { api: { getSession: async () => user && { user } } } },
      "@/src/lib/payments/orders": orderService,
      "@/src/lib/payments/paymentIntent": payments,
    });
    const res = await POST(new Request("https://example.invalid/api/checkout/payment-intent", {
      method: "POST", headers: { "content-type": "application/json", origin: "https://example.invalid" },
      body: JSON.stringify(body),
    }));
    assert.match(res.headers.get("cache-control"), /no-store/);
    return { status: res.status, body: await res.json() };
  }
  function addProduct() {
    const id = new ObjectId().toString();
    products.push({ ...products[0], _id: id, salePrice: 5.29 });
    start.items.push({ productId: id, quantity: 2 });
    keys.push(syntheticKey(id, 2), syntheticKey(id, 3));
  }
  const action = (action) => send({ attemptId: start.attemptId, action });
  const { POST: webhook } = route("../app/api/stripe/webhook/route.ts", env, {
    "@/src/lib/payments/stripe": { paymentStripe: () => sdk, livePayments: () => false },
    "@/src/lib/payments/paymentIntent": payments,
  });
  async function notify(type, object = [...intents.values()][0], overrides = {}) {
    const payload = JSON.stringify({
      id: "evt_" + randomUUID(), object: "event", type, livemode: false, data: { object },
      ...overrides,
    });
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: env.STRIPE_WEBHOOK_SECRET });
    return webhook(new Request("https://example.invalid/api/stripe/webhook", {
      method: "POST", headers: { "stripe-signature": signature }, body: payload,
    }));
  }
  return { send, action, start, calls, intents, paymentIntents, addProduct,
    env, person, payments, notify, webhook };
}

test("checkout exige sessão e recusa montantes, linhas duplicadas e identificadores Stripe do cliente", async () => {
  const { send, start, calls } = paymentFixture();
  assert.equal((await send(start, null)).status, 401);
  for (const extra of [{ amount: 1 }, { items: [{ ...start.items[0], price: 1 }] },
    { items: [...start.items, ...start.items] }, { stripePaymentIntentId: randomUUID() }]) {
    assert.equal((await send({ ...start, ...extra })).status, 400);
  }
  assert.equal(orders.length + reservations.length + calls.length, 0);
});

test("checkout rejeita inativos, fornecedores e preços com frações de cêntimo", async () => {
  const { send, calls } = paymentFixture();
  products[0].status = "inactive";
  assert.equal((await send()).status, 409);
  Object.assign(products[0], { status: "active", source: "supplier" });
  assert.equal((await send()).status, 409);
  Object.assign(products[0], { source: "manual", salePrice: 1.111 });
  assert.equal((await send()).status, 409);
  assert.equal(orders.length + reservations.length + calls.length, 0);
});

test("checkout sem stock na última linha reverte toda a encomenda e as reservas", async () => {
  const { send, addProduct, calls } = paymentFixture();
  addProduct();
  keys.pop();
  const result = await send();
  assert.equal(result.status, 409);
  assert.equal(result.body.noOrder, true);
  assert.equal(orders.length + reservations.length + calls.length, 0);
  assert.ok(keys.every((item) => item.status === "available"));
});

test("checkout com duas linhas conserva preços, reservas, tentativa e Intent em reenvios", async () => {
  const { send, action, addProduct, calls, start, intents } = paymentFixture();
  addProduct();
  const first = await send();
  assert.equal(first.status, 200);
  assert.equal(first.body.amount, 2059);
  const [intent] = intents.values();
  assert.equal(intent.currency, "eur");
  assert.equal(intent.amount, 2059);
  assert.equal(first.body.clientSecret, intent.client_secret);
  assert.equal(JSON.stringify(orders).includes(intent.client_secret), false);
  assert.equal(orders[0].stripePaymentIntentId, intent.id);
  assert.equal(orders[0].fulfillmentStatus, "pending");
  assert.ok(orders[0].items.every((line, i) =>
    String(line.reservationId) === String(reservations[i]._id) && !line.keys));
  products[0].salePrice = 99;
  start.items.reverse();
  assert.deepEqual(await send(), first);
  assert.deepEqual((await action("status")).body, { state: "pending" });
  start.items.pop();
  assert.equal((await send()).status, 409);
  assert.equal(orders.length, 1);
  assert.equal(reservations.length, 2);
  assert.equal(calls.length, 1);
});

test("outra conta não pode iniciar, consultar ou cancelar a mesma tentativa", async () => {
  const { send, start } = paymentFixture();
  assert.equal((await send()).status, 200);
  const other = { id: randomUUID(), email: "other@example.invalid" };
  assert.equal((await send(start, other)).status, 409);
  for (const action of ["cancel", "status"]) {
    assert.equal((await send({ action, attemptId: start.attemptId }, other)).status, 404);
  }
  assert.equal(orders.length, 1);
  assert.equal(keys[0].status, "reserved");
});

test("resposta de criação perdida retém stock e repete a mesma chave idempotente", async (t) => {
  const { send, calls, intents, paymentIntents } = paymentFixture();
  const create = paymentIntents.create;
  t.mock.method(paymentIntents, "create", async (...args) => {
    await create(...args);
    throw new Error("transport");
  }, { times: 1 });
  assert.equal((await send()).status, 503);
  assert.equal(keys[0].status, "reserved");
  assert.equal(orders[0].stripePaymentIntentId, undefined);
  assert.equal((await send()).status, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[0], calls[1]);
  assert.equal(intents.size, 1);
});

test("criação incerta antiga exige revisão manual sem repetir nem libertar", async (t) => {
  const { send, action, paymentIntents } = paymentFixture();
  const create = t.mock.method(paymentIntents, "create", async () => { throw new Error("transport"); });
  assert.equal((await send()).status, 503);
  orders[0].createdAt = new Date(0);
  assert.equal((await action("cancel")).status, 409);
  assert.equal(create.mock.callCount(), 1);
  assert.equal(keys[0].status, "reserved");
});

test("expiração local não permite entrega, libertação genérica nem cancelamento incerto", async (t) => {
  const { send, action, paymentIntents, addProduct } = paymentFixture();
  addProduct();
  await send();
  orders[0].checkoutExpiresAt = new Date(0);
  expire();
  assert.equal((await recoverExpiredReservations(input)).released, 0);
  const ref = { source: "neonkeys", referenceId: reservations[0].referenceId };
  await assert.rejects(deliverKeys(ref), /reconciliation/);
  await assert.rejects(releaseKeys(ref), /reconciliation/);
  t.mock.method(paymentIntents, "cancel", async () => { throw new Error("transport"); }, { times: 1 });
  assert.equal((await send()).status, 503);
  assert.ok(keys.every((item) => item.status === "reserved"));
  assert.deepEqual((await action("status")).body, { state: "canceled" });
  assert.deepEqual((await action("cancel")).body, { state: "canceled" });
  assert.ok(keys.every((item) => item.status === "available"));
  assert.ok(reservations.every((item) => item.status === "released"));
});

function succeed(intent) {
  intent.status = "succeeded";
  intent.amount_received = intent.amount;
}

test("pagamento em processamento após o prazo fica protegido até ao sucesso", async () => {
  const { send, action, intents } = paymentFixture();
  await send();
  orders[0].checkoutExpiresAt = new Date(0);
  const [intent] = intents.values();
  intent.status = "processing";
  assert.deepEqual((await action("cancel")).body, { state: "processing" });
  assert.equal(keys[0].status, "reserved");
  succeed(intent);
  assert.deepEqual((await action("cancel")).body, { state: "completed" });
  assert.equal(orders[0].paymentStatus, "paid");
  assert.equal(keys[0].status, "delivered");
});

test("Intent de outra encomenda, live ou com montante divergente nunca devolve o segredo", async () => {
  const { send, intents } = paymentFixture();
  await send();
  const [intent] = intents.values();
  for (const change of [{ livemode: true }, { amount: 1 }, { metadata: { orderId: randomUUID() } }]) {
    const saved = { ...intent };
    Object.assign(intent, change);
    const response = await send();
    assert.equal(response.status, 409);
    assert.equal(response.body.clientSecret, undefined);
    Object.assign(intent, saved);
  }
});

test("índice único impede associar um PaymentIntent duplicado a duas encomendas", async (t) => {
  const { send, start, paymentIntents } = paymentFixture();
  await send();
  keys.push(syntheticKey(input.productId, 2));
  const create = paymentIntents.create;
  t.mock.method(paymentIntents, "create", async (...args) =>
    ({ ...await create(...args), id: orders[0].stripePaymentIntentId }));
  const result = await send({ ...start, attemptId: randomUUID() });
  assert.equal(result.status, 503);
  assert.equal(result.body.clientSecret, undefined);
  assert.equal(orders[1].stripePaymentIntentId, undefined);
});

test("tentativas concorrentes durante criação não obtêm outro Intent", async (t) => {
  const { send, paymentIntents, calls } = paymentFixture();
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const create = paymentIntents.create;
  t.mock.method(paymentIntents, "create", async (...args) => {
    entered.resolve();
    await release.promise;
    return create(...args);
  });
  const first = send();
  await entered.promise;
  try {
    assert.equal((await send()).status, 409);
  } finally {
    release.resolve();
  }
  assert.equal((await first).status, 200);
  assert.equal(calls.length, 1);
  assert.equal(orders.length, 1);
});

test("falta de stock recupera apenas após cancelar a tentativa vencida de um comprador ausente", async () => {
  const { send, start, intents } = paymentFixture();
  const original = await send();
  const other = { id: randomUUID(), email: "other@example.invalid" };
  const next = { ...start, attemptId: randomUUID() };
  assert.equal((await send(next, other)).status, 409);
  const [abandoned] = intents.values();
  assert.equal(abandoned.status, "requires_payment_method");
  orders[0].checkoutExpiresAt = new Date(0);
  const fresh = await send(next, other);
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.body.clientSecret, original.body.clientSecret);
  assert.equal(abandoned.status, "canceled");
  assert.equal(reservations[0].status, "released");
  assert.equal(orders[1].userId, other.id);
  assert.equal(reservations[1].status, "reserved");
  assert.equal(keys[0].reservationItemId, reservations[1]._id + ":0");
  assert.deepEqual((await send()).body, { state: "canceled" });
});

test("cancelamento com incongruência na última reserva reverte o lote e permite reconciliação", async () => {
  const { addProduct, send, action } = paymentFixture();
  addProduct();
  await send();
  const saved = keys[2].reservationItemId;
  keys[2].reservationItemId = "foreign";
  assert.equal((await action("cancel")).status, 503);
  assert.ok(keys.every((item) => item.status === "reserved"));
  assert.equal(orders[0].paymentStatus, "pending");
  keys[2].reservationItemId = saved;
  assert.deepEqual((await action("status")).body, { state: "canceled" });
  assert.ok(keys.every((item) => item.status === "available"));
});

test("se o pagamento vencer a corrida de cancelamento, conserva todo o stock", async (t) => {
  const { send, action, paymentIntents, intents } = paymentFixture();
  await send();
  orders[0].checkoutExpiresAt = new Date(0);
  const [intent] = intents.values();
  t.mock.method(paymentIntents, "cancel", async () => {
    succeed(intent);
    throw new Error("state changed");
  });
  assert.equal((await action("cancel")).status, 503);
  assert.deepEqual((await action("status")).body, { state: "completed" });
  assert.equal(keys[0].status, "delivered");
  assert.equal(orders[0].fulfillmentStatus, "completed");
});

const promoted = {
  VERCEL: "1", VERCEL_ENV: "production", NODE_ENV: "production",
  MONGODB_URI: "mongodb+srv://sample.mongodb.net/neonkeys-staging",
};

test("Docker aceita apenas o replica set direto de desenvolvimento e nunca a base comercial", () => {
  const local = { MONGODB_URI: scope.localMongoUri, ENEBA_ENV: "sandbox" };
  assert.equal(getStagingUri(local), scope.localMongoUri);
  assert.equal(scope.nonProductionDatabase(local).database, "neonkeys-local");
  assert.throws(() => scope.productionDatabase({ ...promoted, ...local }));
  for (const change of [{ VERCEL: "1" }, { CI: "1" }, { VERCEL_ENV: "preview" },
    { ENEBA_ENV: "production" }, { STRIPE_LIVE_ENABLED: "true" },
    ...["neonkeys-staging", "other"].map(name => ({ MONGODB_URI: scope.localMongoUri.replace("neonkeys-local", name) })),
    { MONGODB_URI: scope.localMongoUri.replace("127.0.0.1", "remote.invalid") },
    { MONGODB_URI: scope.localMongoUri.replace("true", "false") }]) {
    assert.throws(() => getStagingUri({ ...local, ...change }));
  }
});

test("local e Preview não criam um cliente Atlas com a configuração antiga, mesmo com URI disponível", async () => {
  for (const VERCEL_ENV of [undefined, "preview", "development"]) {
    const env = { VERCEL_ENV, MONGODB_URI: promoted.MONGODB_URI };
    const db = route("../src/lib/mongodb.ts", env, { mongodb: { MongoClient: class {
      constructor() { assert.fail("Não deve criar clientes fora do âmbito autorizado"); }
    } } });
    assert.equal(db.client, null);
    assert.equal(db.db, undefined);
    await assert.rejects(db.getDb(), /disabled/);
    await assert.rejects(db.connectDB(), /disabled/);
    for (const name of ["neonkeys-staging", "NeonKeys-Staging", ""]) {
      const mixed = { ...env, MONGODB_URI: "mongodb+srv://sample.mongodb.net/" + name };
      assert.throws(() => scope.nonProductionDatabase(mixed));
      assert.throws(() => getStagingUri(mixed));
    }
  }
});

test("a URI identifica a base promovida apenas em Vercel Production, sem repetir nome e host", () => {
  const { env, account } = productionFixture();
  const settings = { ...env, ...promoted };
  assert.equal(scope.productionDatabase(settings).database, "neonkeys-staging");
  assert.equal(account.productionSeller(settings).database, "neonkeys-staging");
  const stripe = options => route("../src/lib/payments/stripe.ts", options, {
    "server-only": {}, stripe: { default: class FakeStripe {} },
  }).paymentStripe;
  assert.throws(stripe(settings), /commercial inventory/);
  const live = { ...settings, STRIPE_LIVE_ENABLED: "true", STRIPE_SECRET_KEY: "sk_live_" + randomUUID(),
    STRIPE_WEBHOOK_SECRET: "whsec_" + randomUUID(), NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_" + randomUUID() };
  assert.doesNotThrow(stripe(live));
  for (const invalid of [{ VERCEL_ENV: "preview" }, { VERCEL: undefined }, { NODE_ENV: "development" },
    { MONGODB_URI: undefined }, { MONGODB_URI: "mongodb://localhost/test" },
    { MONGODB_URI: "mongodb+srv://sample.mongodb.net.evil.example/shop" },
    { MONGODB_URI: "mongodb+srv://sample.mongodb.net/" }]) {
    assert.throws(() => scope.productionDatabase({ ...settings, ...invalid }));
    assert.throws(() => account.productionSeller({ ...settings, ...invalid }));
    assert.throws(stripe({ ...live, ...invalid }));
  }
});

test("o registo usa só a origem HTTPS da aplicação e rejeita endereços de Preview", () => {
  const { env, account } = productionFixture();
  for (const BETTER_AUTH_URL of [undefined, "http://example.invalid", "https://127.0.0.1",
    "https://app.vercel.app", "https://user@example.invalid", "https://example.invalid/a"]) {
    assert.throws(() => account.productionCallbackUrl({ ...env, BETTER_AUTH_URL }));
  }
  assert.equal(account.productionCallbackUrl({ ...env, BETTER_AUTH_URL: env.BETTER_AUTH_URL + "/" }),
    "https://example.invalid/api/eneba/declared-stock");
});

test("operador local pode registar callbacks sem cliente Atlas, sem autorizar outras operações", async () => {
  const { env, account } = productionFixture();
  Object.assign(env, promoted, { VERCEL: undefined,
    MONGODB_URI: undefined, ENEBA_PROD_OPERATION: "register" });
  const registered = [];
  const service = route("../src/lib/eneba/declaration.ts", env, {
    "server-only": {}, "./account": account, "./stock": {},
    "./client": { enebaGraphQL: async () => ({ P_apiCallbacks: registered }) },
    "./registerCallback": { registerEnebaCallback: async (type, url) => registered.push({ type, url }) },
  });
  assert.throws(() => scope.productionDatabase(env));
  assert.equal((await service.configureAccount("register")).verifiedCallbacks, 3);
  assert.equal((await service.configureAccount("register")).verifiedCallbacks, 3);
  assert.equal(registered.length, 3);
  assert(registered.every(c => c.url === "https://example.invalid/api/eneba/declared-stock"));
  assert.throws(() => account.productionSeller({ ...env, MONGODB_URI: promoted.MONGODB_URI }));
  await assert.rejects(service.configureAccount("enable"), /disabled/);
  for (const op of ["import", "zero", "link", "rollback"]) {
    assert.throws(() => account.productionSeller({ ...env, ENEBA_PROD_OPERATION: op }));
  }
});

test("registo Sandbox só admite o túnel local e nunca substitui um destino diferente", async () => {
  const env = { ENEBA_ENV: "sandbox", ENEBA_AUTH_ID: randomUUID(), ENEBA_AUTH_SECRET: randomUUID(),
    ENEBA_CALLBACK_TOKEN: randomUUID(), ENEBA_CALLBACKS_ENABLED: "true", ENEBA_STOCK_SYNC_ENABLED: "false" };
  const registered = [];
  const service = route("../src/lib/eneba/declaration.ts", env, {
    "server-only": {}, "./account": route("../src/lib/eneba/account.ts", env, {}), "./stock": {},
    "./client": { enebaGraphQL: async () => ({ P_apiCallbacks: registered }) },
    "./registerCallback": { registerEnebaCallback: async (type, url) => registered.push({ type, url }) },
  });
  const tunnel = "https://local-test.trycloudflare.com";
  await assert.rejects(service.registerSandboxCallbacks("https://www.neon-keys.com"));
  env.VERCEL = "1";
  await assert.rejects(service.registerSandboxCallbacks(tunnel));
  delete env.VERCEL;
  assert.equal(registered.length, 0);
  await service.registerSandboxCallbacks(tunnel);
  await service.registerSandboxCallbacks(tunnel);
  await assert.rejects(service.registerSandboxCallbacks("https://other.trycloudflare.com"), /conflict/);
  assert.equal(registered.length, 3);
  assert(registered.every(item => item.url === tunnel + "/api/eneba/declared-stock"));
});

test("ativação sem Atlas exige três callbacks e transmite a recusa da Eneba sem repetir", async () => {
  const { env, account } = productionFixture();
  delete env.MONGODB_URI;
  delete env.VERCEL;
  env.ENEBA_PROD_OPERATION = "enable";
  assert.equal(account.productionSeller(env).database, "");
  for (const change of [{ VERCEL: "1" }, { CI: "true" }, { VERCEL_ENV: "preview" },
    { MONGODB_URI: promoted.MONGODB_URI }]) {
    assert.throws(() => account.productionSeller({ ...env, ...change }));
  }
  const registered = [];
  let mutations = 0;
  const service = route("../src/lib/eneba/declaration.ts", env, {
    "server-only": {}, "./account": account, "./stock": {}, "./registerCallback": {},
    "./client": { enebaGraphQL: async query => {
      if (query.startsWith("query")) return { P_apiCallbacks: registered };
      assert.match(query, /^mutation EnableDeclaredStock/);
      mutations++;
      return { P_enableDeclaredStock: { success: false, failureReason: "NO_RESERVATION_FOUND" } };
    } },
  });
  await assert.rejects(service.configureAccount("enable"), /Missing callback/);
  assert.equal(mutations, 0);
  for (const suffix of ["RESERVATION", "PROVISION", "CANCELLATION"]) {
    registered.push({ type: "DECLARED_STOCK_" + suffix, url: account.productionCallbackUrl(env) });
  }
  await assert.rejects(service.configureAccount("enable"), /Activation refused NO_RESERVATION_FOUND/);
  assert.equal(mutations, 1);
});

test("configuração Stripe recusa chaves ausentes ou live antes de instanciar o SDK", () => {
  const env = { MONGODB_URI: "mongodb+srv://sample.mongodb.net/isolated" };
  const { paymentStripe: testStripe } = route("../src/lib/payments/stripe.ts", env, {
    "server-only": {}, stripe: { default: class FakeStripe {} },
  });
  assert.throws(testStripe, /test configuration/);
  env.STRIPE_SECRET_KEY = "sk_live_" + randomUUID();
  env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = "pk_test_" + randomUUID();
  assert.throws(testStripe, /test configuration/);
  env.STRIPE_SECRET_KEY = "sk_test_" + randomUUID();
  assert.doesNotThrow(testStripe);
  env.MONGODB_URI = promoted.MONGODB_URI;
  assert.throws(testStripe, /non-production/);
  env.MONGODB_URI = "mongodb+srv://sample.mongodb.net/isolated";
  env.VERCEL_ENV = "production";
  assert.throws(testStripe, /commercial inventory/);
  delete env.VERCEL_ENV;
  env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = "pk_live_" + randomUUID();
  assert.throws(testStripe, /test configuration/);
});

test("Stripe Live exige ativação, Vercel Production, Atlas segregado e segredos exclusivos", () => {
  const env = {
    VERCEL: "1", VERCEL_ENV: "production", STRIPE_LIVE_ENABLED: "true",
    STRIPE_SECRET_KEY: "sk_live_" + randomUUID(), STRIPE_WEBHOOK_SECRET: "whsec_" + randomUUID(),
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_" + randomUUID(),
    MONGODB_URI: "mongodb+srv://example.mongodb.net/shop-staging-eu",
  };
  const configured = settings => route("../src/lib/payments/stripe.ts", settings, {
    "server-only": {}, stripe: { default: class FakeStripe {} },
  }).paymentStripe;
  assert.doesNotThrow(configured(env));
  for (const change of [{ VERCEL: undefined }, { VERCEL_ENV: "preview" }, { STRIPE_LIVE_ENABLED: undefined },
    { STRIPE_WEBHOOK_SECRET: "" }, { STRIPE_SECRET_KEY: "test" }, { MONGODB_URI: "mongodb+srv://other.invalid/shop" },
    { NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_example" },
    { STRIPE_SECRET_KEY: "sk_test_example" }]) {
    assert.throws(configured({ ...env, ...change }));
  }
});

test("schema Mongoose aceita encomenda própria sem chaves nem fornecedor e declara índices únicos", async () => {
  const { OrderModel: Model } = load("../src/models/order.ts");
  const { send } = paymentFixture();
  await send();
  const doc = new Model(orders[0]);
  await doc.validate();
  assert.equal(doc.items[0].keys, undefined);
  assert.equal(doc.items[0].supplier, undefined);
  assert.equal(doc.items[0].reservationId.toString(), String(reservations[0]._id));
  for (const field of ["attemptId", "stripePaymentIntentId"]) {
    assert.ok(Model.schema.indexes().some(([index, options]) =>
      index[field] && options.unique && options.sparse));
  }
  doc.items[0].unitSalePrice = 1.1;
  await assert.rejects(doc.validate());
});

test("reservas Stripe não são elegíveis para a pesquisa de expiração da Etapa 1", async () => {
  const { InventoryReservationModel: Model } = load("../src/models/inventoryReservation.tsx");
  const { send } = paymentFixture();
  await send();
  const afterDeadline = new Date(orders[0].checkoutExpiresAt.getTime() + 1);
  const legacyQuery = { status: "reserved", expiresAt: { $lte: afterDeadline } };
  assert.equal(reservations.filter(sift(legacyQuery)).length, 0);
  assert.equal(keys[0].reservationExpiresAt, null);
  const doc = new Model(reservations[0]);
  assert.equal(doc.expiresAt, undefined);
  await doc.validate();
  doc.paymentOrderId = undefined;
  await assert.rejects(doc.validate(), /expiresAt/);
  doc.expiresAt = afterDeadline;
  await doc.validate();
});

const { deferredOptions, paymentElementOptions, confirmSelectedPayment } =
  load("../src/components/checkout/paymentMethods.ts");

test("Elements diferido e PaymentIntent permitem métodos dinâmicos com redirecionamento em EUR", async () => {
  const { send, intents } = paymentFixture();
  const response = await send();
  const [intent] = intents.values();
  assert.equal(response.status, 200);
  assert.equal(intent.currency, "eur");
  assert.equal(intent.automatic_payment_methods.enabled, true);
  assert.equal(intent.automatic_payment_methods.allow_redirects, "always");
  assert.equal(intent.allowed_payment_method_types, undefined);
  assert.equal(intent.excluded_payment_method_types, undefined);
  assert.deepEqual(response.body.paymentMethodTypes, intent.payment_method_types);

  const options = deferredOptions(response.body.amount);
  assert.equal(options.mode, "payment");
  assert.equal(options.amount, intent.amount);
  assert.equal(options.currency, intent.currency);
  assert.equal(options.paymentMethodTypes, undefined);
  assert.equal(options.allowedPaymentMethodTypes, undefined);
  assert.equal(options.excludedPaymentMethodTypes, undefined);
  for (const wallet of ["applePay", "googlePay", "link"]) {
    assert.notEqual(paymentElementOptions.wallets?.[wallet], "never");
  }
  assert.notEqual(paymentElementOptions.fields.billingDetails.phone, "never");
});

test("seleção compatível confirma com o SDK e exige verificação do servidor", async () => {
  const { send } = paymentFixture();
  const { body } = await send();
  const elements = {};
  const return_url = "https://example.invalid/checkout";
  for (const method of ["card", "mb_way", "revolut_pay", "apple_pay", "google_pay", "link"]) {
    let calls = 0;
    const stripe = {
      async confirmPayment(options) {
        calls++;
        assert.equal(options.redirect, "if_required");
        assert.equal(options.confirmParams.return_url, return_url);
        assert.equal(options.elements, elements);
        assert.equal(options.clientSecret, body.clientSecret);
        return { paymentIntent: { status: "succeeded" } };
      },
    };
    assert.equal(await confirmSelectedPayment(stripe, elements, body, method, { return_url }), "check_status");
    assert.equal(calls, 1);
  }
  assert.equal(orders[0].paymentStatus, "pending");
  assert.equal(orders[0].fulfillmentStatus, "pending");
  assert.equal(keys[0].status, "reserved");
});

test("Pix ausente em EUR e tentativa antiga limitada a cartão bloqueiam confirmação incompatível", async () => {
  const { send, intents } = paymentFixture();
  const stripe = { confirmPayment: () => assert.fail("Confirmação inesperada") };
  const { body } = await send();
  assert.equal(await confirmSelectedPayment(stripe, {}, body, "pix", {}), "unavailable");
  const [intent] = intents.values();
  intent.payment_method_types = ["card"];
  const retry = await send();
  assert.deepEqual(retry.body.paymentMethodTypes, ["card"]);
  for (const selected of [undefined, "mb_way", "revolut_pay", "link"]) {
    assert.equal(await confirmSelectedPayment(stripe, {}, retry.body, selected, {}), "unavailable");
  }
  intent.payment_method_types = [];
  const empty = await send();
  assert.equal(empty.status, 409);
  assert.equal(empty.body.clientSecret, undefined);
  assert.equal(intents.size, 1);
});

test("regresso da autorização externa não volta a confirmar nem entrega durante processamento", async () => {
  const { send, action, intents, calls } = paymentFixture();
  await send();
  const [intent] = intents.values();
  intent.status = "requires_action";
  intent.next_action = { type: "redirect_to_url" };
  assert.deepEqual((await action("status")).body, { state: "requires_action" });
  assert.deepEqual((await send()).body, { state: "requires_action" });
  assert.equal(keys[0].status, "reserved");
  intent.status = "processing";
  orders[0].checkoutExpiresAt = new Date(0);
  assert.deepEqual((await action("status")).body, { state: "processing" });
  succeed(intent);
  assert.deepEqual((await action("status")).body, { state: "completed" });
  assert.equal(calls.length, 1);
  assert.equal(orders[0].paymentStatus, "paid");
  assert.equal(orders[0].fulfillmentStatus, "completed");
  assert.equal(keys[0].status, "delivered");
});

test("autorização externa recusada permite tentar outro método no mesmo Intent", async () => {
  const { send, action, intents, calls } = paymentFixture();
  const { body } = await send();
  const [intent] = intents.values();
  intent.status = "requires_action";
  assert.equal((await action("status")).body.state, "requires_action");
  intent.status = "requires_payment_method";
  assert.equal((await action("status")).body.state, "pending");
  assert.deepEqual((await send()).body, body);
  assert.equal(calls.length, 1);
  assert.equal(keys[0].status, "reserved");
});

const successEvent = "payment_intent.succeeded";

async function paidFixture() {
  const fixture = paymentFixture();
  fixture.addProduct();
  assert.equal((await fixture.send()).status, 200);
  const [intent] = fixture.intents.values();
  succeed(intent);
  return { ...fixture, intent };
}

test("webhook valida os bytes exatos, assinatura, tolerância, segredo e ambiente", async () => {
  const { webhook, notify, env, intent } = await paidFixture();
  const payload = JSON.stringify({ type: successEvent, data: { object: intent }, livemode: false });
  const sign = (timestamp) => Stripe.webhooks.generateTestHeaderString({
    payload, secret: env.STRIPE_WEBHOOK_SECRET, timestamp,
  });
  const post = (body, signature) => webhook(new Request("https://example.invalid/", {
    method: "POST", headers: signature ? { "stripe-signature": signature } : {}, body,
  }));
  assert.equal((await post(payload)).status, 400);
  assert.equal((await post(payload, "invalid")).status, 400);
  assert.equal((await post(payload + " ", sign())).status, 400);
  assert.equal((await post(payload, sign(Math.floor(Date.now() / 1000) - 600))).status, 400);
  assert.equal((await notify(successEvent, intent, { livemode: true })).status, 400);
  assert.equal((await notify(successEvent, { ...intent, livemode: true })).status, 400);
  assert.equal((await notify("customer.created")).status, 200);
  delete env.STRIPE_WEBHOOK_SECRET;
  assert.equal((await post(payload, "invalid")).status, 503);
  assert.equal(orders[0].paymentStatus, "pending");
  assert.ok(keys.every((item) => item.status === "reserved"));
});

test("evento válido, duplicados e eventos antigos entregam uma só vez todas as unidades", async (t) => {
  const { intent, notify, action } = await paidFixture();
  const updateKeys = t.mock.method(ProductKeyModel, "updateMany");
  const event = { id: "evt_" + randomUUID() };
  const expected = reservations.flatMap((row) => row.keyIds.map(String));
  failRead = true; // Entregar não requer desencriptação.
  for (let i = 0; i < 2; i++) {
    const res = await notify(successEvent, intent, event);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "");
  }
  assert.equal((await notify(successEvent)).status, 200);
  for (const [type, status] of [
    ["payment_intent.payment_failed", "requires_payment_method"],
    ["payment_intent.processing", "processing"],
    ["payment_intent.canceled", "canceled"],
    ["charge.refunded", "succeeded"],
    ["charge.dispute.created", "succeeded"],
  ]) {
    assert.equal((await notify(type, { ...intent, status, amount_received: 0 })).status, 200);
  }
  assert.deepEqual((await action("cancel")).body, { state: "completed" });
  assert.equal(updateKeys.mock.callCount(), 2);
  assert.equal(orders[0].paymentStatus, "paid");
  assert.equal(orders[0].fulfillmentStatus, "completed");
  assert.ok(orders[0].items.every((line) => line.fulfillment.status === "completed" && !line.keys));
  assert.ok(reservations.every((row) => row.status === "delivered"));
  assert.deepEqual(reservations.flatMap((row) => row.keyIds.map(String)), expected);
  assert.equal(new Set(expected).size, 3);
  assert.ok(keys.every((key) => key.status === "delivered" && key.deliveredAt));
  await assert.rejects(deliverKeys(reservations[0]), /reconciliation/);
});

test("montante, recebido, moeda, modo, metadata ou associação divergentes impedem entrega", async () => {
  const { intent, notify } = await paidFixture();
  const snapshot = { ...intent };
  for (const change of [{ amount: 1 }, { amount_received: 1 }, { currency: "usd" },
    { metadata: { orderId: randomUUID() } }, { livemode: true }, { status: "processing" }]) {
    Object.assign(intent, change);
    assert.equal((await notify(successEvent, snapshot)).status, 503);
    Object.assign(intent, snapshot);
  }
  assert.equal((await notify(successEvent, { ...intent, currency: "usd" })).status, 503);
  assert.equal((await notify(successEvent, { ...intent, id: "pi_" + randomUUID() })).status, 503);
  assert.equal((await notify(successEvent, { ...intent, id: "pi_" + randomUUID(), metadata: {} })).status, 200);
  delete orders[0].stripePaymentIntentId;
  assert.equal((await notify(successEvent)).status, 503);
  assert.equal(orders[0].stripePaymentIntentId, undefined);
  assert.equal(orders[0].paymentStatus, "pending");
  assert.ok(keys.every((key) => key.status === "reserved"));
});

test("webhooks simultâneos respeitam o bloqueio e o reenvio não duplica a entrega", async (t) => {
  const { paymentIntents, notify } = await paidFixture();
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const retrieve = paymentIntents.retrieve;
  t.mock.method(paymentIntents, "retrieve", async (id) => {
    entered.resolve();
    await release.promise;
    return retrieve(id);
  });
  const change = t.mock.method(ProductKeyModel, "updateMany");
  const first = notify(successEvent);
  await entered.promise;
  try {
    assert.equal((await notify(successEvent)).status, 503);
  } finally {
    release.resolve();
  }
  assert.equal((await first).status, 200);
  assert.equal((await notify(successEvent)).status, 200);
  assert.equal(change.mock.callCount(), 2);
});

test("falha na segunda linha mantém pagamento confirmado, reverte todas as entregas e permite retomar", async () => {
  const { notify, action } = await paidFixture();
  const original = keys[2].reservationItemId;
  keys[2].reservationItemId = "foreign";
  assert.equal((await notify(successEvent)).status, 503);
  assert.equal(orders[0].paymentStatus, "paid");
  assert.equal(orders[0].fulfillmentStatus, "failed");
  assert.ok(reservations.every((row) => row.status === "reserved"));
  assert.ok(keys.every((key) => key.status === "reserved"));
  assert.deepEqual((await action("status")).body, { state: "delivery_pending" });
  keys[2].reservationItemId = original;
  assert.deepEqual((await action("status")).body, { state: "completed" });
  assert.ok(keys.every((key) => key.status === "delivered"));
});

test("perda da resposta após commit não converte uma entrega concluída em falha", async (t) => {
  const { notify } = await paidFixture();
  const updateKeys = t.mock.method(ProductKeyModel, "updateMany");
  t.mock.method(session, "endSession", async () => { throw new Error("transport"); }, { times: 1 });
  assert.equal((await notify(successEvent)).status, 503);
  assert.equal(orders[0].fulfillmentStatus, "completed");
  assert.equal((await notify(successEvent)).status, 200);
  assert.equal(updateKeys.mock.callCount(), 2);
});

test("Stripe indisponível não altera o inventário e um reenvio posterior recupera a encomenda", async (t) => {
  const { notify, paymentIntents } = await paidFixture();
  t.mock.method(paymentIntents, "retrieve", async () => { throw new Error("transport"); }, { times: 1 });
  assert.equal((await notify(successEvent)).status, 503);
  assert.ok(keys.every((key) => key.status === "reserved"));
  assert.equal((await notify(successEvent)).status, 200);
  assert.ok(keys.every((key) => key.status === "delivered"));
});

test("método assíncrono mantém reservas durante processamento e falha recuperável", async () => {
  const { send, notify, intents, calls } = paymentFixture();
  const { body } = await send();
  const [intent] = intents.values();
  intent.status = "processing";
  assert.equal((await notify("payment_intent.processing")).status, 200);
  assert.equal(orders[0].paymentStatus, "processing");
  intent.status = "requires_payment_method";
  assert.equal((await notify("payment_intent.payment_failed")).status, 200);
  assert.equal(orders[0].paymentStatus, "pending");
  assert.equal(keys[0].status, "reserved");
  assert.deepEqual((await send()).body, body);
  assert.equal(calls.length, 1);
  orders[0].checkoutExpiresAt = new Date(0);
  succeed(intent);
  assert.equal((await notify("payment_intent.processing", { ...intent, status: "processing" })).status, 200);
  assert.equal(keys[0].status, "delivered");
});

test("apenas o cancelamento confirmado liberta todas as linhas, incluindo reenvios", async () => {
  const { send, notify, intents, addProduct } = paymentFixture();
  addProduct();
  await send();
  const [intent] = intents.values();
  await notify("payment_intent.canceled", { ...intent, status: "canceled" });
  assert.ok(keys.every((key) => key.status === "reserved"));
  intent.status = "canceled";
  for (let i = 0; i < 2; i++) assert.equal((await notify("payment_intent.canceled")).status, 200);
  assert.equal(orders[0].paymentStatus, "canceled");
  assert.ok(keys.every((key) => key.status === "available"));
  assert.ok(reservations.every((row) => row.status === "released"));
});

test("lote recupera pagamento sem webhook, estado antigo e bloqueio abandonado sem varrer Preview", async () => {
  const { env, payments } = await paidFixture();
  const order = orders[0];
  order.paymentStatus = "processing";
  order.stripeStatus = "succeeded";
  order.updatedAt = new Date(0);
  order.paymentLockUntil = new Date(Date.now() + 60_000);
  env.VERCEL_ENV = "preview";
  await assert.rejects(payments.reconcilePaymentBatch(), /disabled/);
  env.VERCEL_ENV = "production";
  assert.equal((await payments.reconcilePaymentBatch()).scanned, 0);
  order.paymentLockUntil = new Date(0);
  assert.equal((await payments.reconcilePaymentBatch()).scanned, 1);
  assert.equal(orders[0].fulfillmentStatus, "completed");
  assert.equal((await payments.reconcilePaymentBatch()).scanned, 0);
});

test("lote retoma falha entre a gravação do pagamento e a entrega", async (t) => {
  const { env, payments, notify } = await paidFixture();
  t.mock.method(ProductKeyModel, "startSession", async () => { throw new Error("offline"); }, { times: 1 });
  assert.equal((await notify(successEvent)).status, 503);
  assert.equal(orders[0].fulfillmentStatus, "failed");
  assert.equal(orders[0].paymentStatus, "paid");
  env.VERCEL_ENV = "production";
  assert.equal((await payments.reconcilePaymentBatch()).failed, 0);
  assert.equal(orders[0].fulfillmentStatus, "completed");
});

test("lote cancela abandonos após o prazo e mantém stock quando a Stripe falha", async (t) => {
  const { send, env, payments, paymentIntents } = paymentFixture();
  await send();
  env.VERCEL_ENV = "production";
  orders[0].checkoutExpiresAt = new Date(0);
  t.mock.method(paymentIntents, "cancel", async () => { throw new Error("transport"); }, { times: 1 });
  assert.equal((await payments.reconcilePaymentBatch()).failed, 1);
  assert.equal(keys[0].status, "reserved");
  assert.equal((await payments.reconcilePaymentBatch()).failed, 0);
  assert.equal(keys[0].status, "available");
});

test("a revelação é privada, exige pagamento e entrega e relê as mesmas unidades pela ordem original", async () => {
  const { person, notify } = await paidFixture();
  async function reveal(user, origin = "https://example.invalid") {
    const { POST } = route("../app/api/checkout/keys/route.ts", {}, {
      "@/src/lib/payments/history": history,
      "@/src/lib/auth": { auth: { api: { getSession: async () => user && { user } } } },
      "@/src/lib/mongodb": { connectDB: async () => {} },
      "@/src/models/order": { OrderModel },
      "@/src/lib/inventory/reservations": inventory,
    });
    const res = await POST(new Request("https://example.invalid/api/checkout/keys", {
      method: "POST", headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ orderId: orders[0]._id.toString() }),
    }));
    assert.match(res.headers.get("cache-control"), /private, no-store/);
    return res;
  }
  assert.equal((await reveal(person)).status, 404);
  await notify(successEvent);
  assert.equal((await reveal(null)).status, 401);
  assert.equal((await reveal({ id: randomUUID() })).status, 404);
  assert.equal((await reveal(person, "https://other.invalid")).status, 403);
  failRead = true;
  assert.equal((await reveal(person)).status, 503);
  failRead = false;
  const first = await (await reveal(person)).json();
  assert.deepEqual(first.items.flatMap((item) => item.keys), keys.map((key) => key.encryptedKey));
  assert.deepEqual(await (await reveal(person)).json(), first);
  const ref = reservations[1].paymentOrderId;
  reservations[1].paymentOrderId = new ObjectId();
  const invalid = await reveal(person);
  assert.equal(invalid.status, 503);
  assert.deepEqual(await invalid.json(), {});
  reservations[1].paymentOrderId = ref;
  orders[0].paymentStatus = "refunded";
  assert.equal((await reveal(person)).status, 404);
  assert.ok(keys.every((item) => item.status === "delivered"));
});

test("recusa mantém a tentativa reutilizável sem guardar dados do erro Stripe", async () => {
  const { send, action, intents, notify, person, calls } = paymentFixture();
  const first = await send();
  const [intent] = intents.values();
  const privateDetail = randomUUID();
  intent.last_payment_error = { message: privateDetail };
  const failed = { ...intent };
  assert.equal((await notify("payment_intent.payment_failed")).status, 200);
  assert.deepEqual((await action("status")).body, { state: "retryable" });
  assert.equal((await history.orderHistory(person.id))[0].status, "retryable");
  assert.ok(!JSON.stringify(orders).includes(privateDetail));
  assert.equal(keys[0].status, "reserved");
  assert.deepEqual((await send()).body, first.body);
  assert.equal(calls.length, 1);
  succeed(intent);
  assert.equal((await notify("payment_intent.payment_failed", failed)).status, 200);
  assert.equal((await notify(successEvent)).status, 200);
  assert.equal(orders[0].paymentAttemptFailed, undefined);
  assert.equal(keys[0].status, "delivered");
});

test("repetir uma criação perdida consulta o estado atual antes de voltar a confirmar", async (t) => {
  const { send, paymentIntents, calls } = paymentFixture();
  const create = paymentIntents.create;
  let cached;
  t.mock.method(paymentIntents, "create", async (...args) => {
    const current = await create(...args);
    if (cached) return cached;
    cached = { ...current };
    current.status = "processing";
    throw new Error("transport");
  });
  assert.equal((await send()).status, 503);
  assert.deepEqual((await send()).body, { state: "processing" });
  assert.equal(calls.length, 2);
  assert.equal(calls[0], calls[1]);
  assert.equal(keys[0].status, "reserved");
});

test("expiração durante autorização externa mantém todas as linhas se a Stripe não confirmar cancelamento", async (t) => {
  const { send, addProduct, action, notify, intents, paymentIntents } = paymentFixture();
  addProduct();
  await send();
  const [intent] = intents.values();
  intent.status = "requires_action";
  orders[0].checkoutExpiresAt = new Date(0);
  t.mock.method(paymentIntents, "cancel", async () => {
    intent.status = "processing";
    throw new Error("state changed");
  });
  assert.equal((await action("status")).status, 503);
  for (const status of ["processing", "requires_capture"]) {
    intent.status = status;
    assert.deepEqual((await action("cancel")).body, { state: "processing" });
    assert.ok(keys.every((key) => key.status === "reserved"));
  }
  succeed(intent);
  assert.equal((await notify(successEvent)).status, 200);
  assert.ok(keys.every((key) => key.status === "delivered"));
});

test("cancelamento com montante recebido incoerente nunca devolve stock", async () => {
  const { send, intents, notify, action } = paymentFixture();
  await send();
  const [intent] = intents.values();
  Object.assign(intent, { status: "canceled", amount_received: 1 });
  assert.equal((await notify("payment_intent.canceled")).status, 503);
  assert.equal((await action("cancel")).status, 409);
  assert.equal(keys[0].status, "reserved");
  assert.equal(reservations[0].status, "reserved");
});

test("duas faltas distintas recuperam por produto e eventos antigos não libertam a nova compra", async () => {
  const { start, send, addProduct, intents, notify } = paymentFixture();
  addProduct();
  for (const item of start.items) {
    const previous = await send({ items: [item], attemptId: randomUUID() });
    assert.equal(previous.status, 200);
  }
  for (const order of orders) order.checkoutExpiresAt = new Date(0);
  const buyer = { id: randomUUID(), email: "other@example.invalid" };
  assert.equal((await send(start, buyer)).status, 200);
  const [first, second, current] = intents.values();
  const allocated = keys.map((key) => key.reservationItemId);
  for (const old of [first, second]) {
    assert.equal(old.status, "canceled");
    assert.equal((await notify("payment_intent.canceled", old)).status, 200);
    assert.equal((await notify("payment_intent.processing", { ...old, status: "processing" })).status, 200);
  }
  assert.deepEqual(keys.map((key) => key.reservationItemId), allocated);
  assert.ok(keys.every((key) => key.status === "reserved"));
  succeed(current);
  assert.equal((await notify(successEvent, current)).status, 200);
  assert.equal((await notify("payment_intent.canceled", second)).status, 200);
  assert.equal(reservations.filter((row) => row.status === "delivered").length, 2);
  assert.ok(keys.every((key) => key.status === "delivered"));
});

test("histórico separa titulares e expõe apenas dados de apresentação de todas as linhas", async () => {
  const { person, notify } = await paidFixture();
  await notify(successEvent);
  const order = orders[0];
  const other = randomUUID();
  orders.push({ ...order, _id: new ObjectId(), userId: other });
  orders.push({ ...order, _id: new ObjectId(), attemptId: "" });
  order.items[0].keys = [{ value: randomUUID() }];
  order.items[1].name = "Second game";
  const rows = await history.orderHistory(person.id);
  assert.equal(rows.length, 1);
  assert.equal((await history.orderHistory(randomUUID())).length, 0);
  assert.deepEqual(rows[0], {
    id: String(order._id), createdAt: order.createdAt.getTime(), total: 2059, status: "completed",
    items: [
      { name: "Synthetic", platform: "PC", quantity: 1, unitSalePrice: 1001 },
      { name: "Second game", platform: "PC", quantity: 2, unitSalePrice: 529 },
    ],
  });
  const now = order.createdAt.getTime() + 8 * 86_400_000;
  assert.equal(filterOrders(rows, "SECOND", "completed", "30d", now).length, 1);
  assert.equal(filterOrders(rows, "#" + rows[0].id.slice(-8), "all", "all", now).length, 1);
  assert.equal(filterOrders(rows, "", "all", "7d", now).length, 0);
  assert.equal(filterOrders(rows, "", "pending", "all", now).length, 0);
});

test("histórico distingue entrega em recuperação de pagamento em aberto ou cancelado", async () => {
  const { person, notify } = await paidFixture();
  const status = async () => (await history.orderHistory(person.id))[0].status;
  assert.equal(await status(), "pending");
  const original = reservations[1].quantity;
  reservations[1].quantity = 9;
  assert.equal((await notify(successEvent)).status, 503);
  assert.equal(await status(), "paid");
  assert.equal(orders.filter(sift(history.deliveredOrdersFor(person.id))).length, 0);
  reservations[1].quantity = original;
  assert.equal((await notify(successEvent)).status, 200);
  assert.equal(await status(), "completed");
  assert.equal(orders.filter(sift(history.deliveredOrdersFor(person.id))).length, 1);
  assert.equal(orders.filter(sift(history.deliveredOrdersFor(randomUUID()))).length, 0);
  for (const state of ["refunded", "canceled", "processing", "failed"]) {
    orders[0].paymentStatus = state;
    assert.equal(await status(), state);
    assert.equal(orders.filter(sift(history.deliveredOrdersFor(person.id))).length, 0);
  }
});

test("histórico renderiza seis encomendas por página e soma apenas pagamentos confirmados", () => {
  const { OrderHistory } = load("../src/components/orders/orderHistory.tsx");
  const render = (orders) => renderToStaticMarkup(createElement(OrderHistory, { orders }));
  assert.match(render([]), /You have no orders yet/);
  const states = ["completed", "paid", "canceled", "pending", "refunded", "retryable", "processing"];
  const rows = states.map((status, i) => ({
    id: String(i).padStart(24, "0"), createdAt: Date.now(), status, total: 2059,
    items: [
      { name: "Game " + i, platform: "PC", quantity: 1, unitSalePrice: 1001 },
      { name: "Other", platform: "PC", quantity: 2, unitSalePrice: 529 },
    ],
  }));
  const html = render(rows);
  assert.match(html, /€41\.18/);
  assert.match(html, /2 × Other/);
  assert.doesNotMatch(html, /Game 6/);
  assert.equal(html.match(/View details/g).length, 6);
});

const availability = load("../src/utils/availability.ts");
const catalog = load("../src/lib/products.ts");
const { POST: checkStock } = load("../app/api/cart/availability/route.ts");
const { useCartStore: cart } = load("../src/context/cartContext.ts");
const { shopOptions, shopResults, shopPage, initialFilters } = load("../src/utils/shopfilters.ts");
const { safeRedirect } = load("../src/utils/redirect.ts");
const { getDiscountPercent } = load("../src/utils/priceFunctions.ts");

function checkCart(ids, quantities) {
  return checkStock(new Request("https://example.invalid/api/cart/availability", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids, quantities }),
  }));
}

test("catálogo mantém jogos ativos esgotados e conta só chaves que a reserva pode adquirir", async () => {
  paymentFixture();
  const id = input.productId;
  keys.push(...["reserved", "delivered", "disabled"].map((status) => ({ ...syntheticKey(id, 2), status })));
  keys.push({ ...syntheticKey(id, 3), deliveredAt: new Date() });
  keys.push({ ...syntheticKey(id, 4), reservationItemId: "occupied" });
  const [game] = await catalog.getProducts();
  assert.equal(availability.stockLabel(game), "");
  assert(!Object.hasOwn(game, "stock"));
  keys[0].status = "reserved";
  const [empty] = await catalog.getProducts();
  assert.equal(availability.stockLabel(empty), "OUT OF STOCK");
  assert.equal(availability.quantityLimit(empty), 0);
  products[0].status = "inactive";
  assert.deepEqual(await catalog.getProducts(), []);
});

function cartApi(t) {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/api/cart/availability");
    const { ids, quantities } = JSON.parse(options.body);
    return checkCart(ids, quantities);
  });
}

test("carrinho impede adição sem stock, quantidades inválidas, excesso e duplicações", async t => {
  cartApi(t);
  paymentFixture();
  const [game] = await catalog.getProducts();
  const { addItem, updateQuantity, clearCart } = cart.getState();
  clearCart();
  for (const row of [{ stockStatus: "unknown" }, { stockStatus: "out_of_stock" }, { source: "supplier" }]) {
    assert.equal(await addItem({ ...game, ...row }), false);
  }
  for (const quantity of [-1, 0, 0.5, 2, NaN, Infinity]) assert.equal(await addItem(game, quantity), false);
  keys[0].status = "reserved";
  assert.equal(await addItem(game), false);
  keys[0].status = "available";
  assert.equal(await addItem(game), true);
  assert.equal(await addItem(game), false);
  for (const quantity of [0, -1, 1.5, 2, 11, NaN]) await updateQuantity(game.id, quantity);
  assert.equal(cart.getState().items[0].increaseFailed, true);
  assert.equal(cart.getState().items[0].quantity, 1);
  for (let i = 2; i < 12; i++) keys.push(syntheticKey(game.id, i));
  assert.equal(await addItem(game, 9), true);
  assert.equal(await addItem(game), false);
  assert.equal(cart.getState().items.length, 1);
  assert.equal(cart.getState().items[0].quantity, 10);
  assert.equal(reservations.length, 0);
});

test("duas adições em simultâneo não duplicam uma unidade e falha da consulta bloqueia a compra", async t => {
  paymentFixture();
  const [game] = await catalog.getProducts();
  const { clearCart, addItem } = cart.getState();
  clearCart();
  cartApi(t);
  const outcomes = await Promise.all([addItem(game), addItem(game)]);
  assert.equal(outcomes.filter(Boolean).length, 1);
  assert.equal(cart.getState().items[0].quantity, 1);
  clearCart();
  t.mock.method(ProductKeyModel, "aggregate", async () => { throw new Error("unavailable"); });
  assert.equal(await addItem(game), false);
  assert.equal(cart.getState().items.length, 0);
});

test("validação em lote é privada, não devolve chaves e rejeita identificadores inválidos", async (t) => {
  const { start, addProduct } = paymentFixture();
  addProduct();
  const ids = start.items.map((row) => row.productId);
  const find = t.mock.method(ProductModel, "find");
  const count = t.mock.method(ProductKeyModel, "aggregate");
  for (const invalid of [[], [ids[0], ids[0]], [{}], ["invalid"], Array.from({ length: 21 }, () => String(new ObjectId()))]) {
    assert.equal((await checkCart(invalid)).status, 400);
  }
  const response = await checkCart(ids);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const body = await response.json();
  assert.deepEqual(body.products.map((item) => item.quantityAvailable), [true, true]);
  assert(body.products.every(p => !Object.hasOwn(p, "stock")));
  for (const values of [[1], [1, 11], [1, 0], [1, 2.5]]) assert.equal((await checkCart(ids, values)).status, 400);
  assert.doesNotMatch(JSON.stringify(body), /fingerprint|encryptedKey|reservation|synthetic-/);
  assert.equal(find.mock.callCount(), 1);
  assert.equal(count.mock.callCount(), 1);
  assert.equal(reservations.length, 0);
});

test("produto esgota ou é desativado depois da adição sem remover a linha", async t => {
  cartApi(t);
  paymentFixture();
  const [game] = await catalog.getProducts();
  const { clearCart, addItem, refreshProducts, removeItem } = cart.getState();
  clearCart();
  await addItem(game);
  keys[0].status = "reserved";
  refreshProducts((await (await checkCart([game.id])).json()).products);
  assert.match(availability.stockIssue(cart.getState().items[0]), /Out of stock/);
  products[0].status = "inactive";
  refreshProducts((await (await checkCart([game.id])).json()).products);
  assert.match(availability.stockIssue(cart.getState().items[0]), /unavailable/);
  assert.equal(cart.getState().items[0].quantity, 1);
  removeItem(game.id);
  assert.equal(cart.getState().items.length, 0);
});

test("revalidação identifica todas as faltas, atualiza preços e permite redução explícita", async t => {
  cartApi(t);
  const { addProduct } = paymentFixture();
  addProduct();
  products[1].name = "Second";
  const games = await catalog.getProducts();
  const { clearCart, addItem, refreshProducts, updateQuantity } = cart.getState();
  clearCart();
  await addItem(games[0]);
  await addItem(games[1], 2);
  products.shift();
  products[0].salePrice = 8.19;
  keys.pop();
  refreshProducts((await (await checkCart(games.map((game) => game.id), [1, 2])).json()).products);
  const [first, second] = cart.getState().items;
  assert.equal(first.product.name, "Synthetic");
  assert.match(availability.stockIssue(first), /unavailable/);
  assert.equal(second.product.name, "Second");
  assert.equal(second.product.price, 8.19);
  assert.equal(availability.stockIssue(second), "Insufficient stock. Reduce the quantity.");
  updateQuantity(second.product.id, 1);
  refreshProducts((await (await checkCart([second.product.id], [1])).json()).products);
  assert.equal(availability.stockIssue(cart.getState().items[1]), "");
});

test("stock muda depois da validação e antes de reservar, sem cobrança nem entrega parcial", async () => {
  const { send, start, addProduct, calls } = paymentFixture();
  addProduct();
  const ids = start.items.map(({ productId }) => productId);
  assert.deepEqual((await (await checkCart(ids, [1, 2])).json()).products.map(p => p.quantityAvailable), [true, true]);
  keys[2].status = "reserved";
  const result = await send();
  assert.equal(result.status, 409);
  assert.equal(result.body.noOrder, true);
  assert.equal(calls.length + reservations.length + orders.length, 0);
  assert.deepEqual((await (await checkCart(ids, [1, 2])).json()).products.map(p => p.quantityAvailable), [true, false]);
});

test("duas contas veem a última chave e apenas a primeira conclui a reserva", async (t) => {
  const { start, send, paymentIntents, calls } = paymentFixture();
  const snapshots = await Promise.all([checkCart([input.productId]), checkCart([input.productId])]);
  for (const snapshot of snapshots) assert.equal((await snapshot.json()).products[0].quantityAvailable, true);
  const reserved = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const create = paymentIntents.create;
  t.mock.method(paymentIntents, "create", async (...args) => {
    reserved.resolve();
    await resume.promise;
    return create(...args);
  });
  const winner = send();
  await reserved.promise;
  try {
    const loser = await send({ ...start, attemptId: randomUUID() }, { id: randomUUID(), email: "other@example.invalid" });
    assert.equal(loser.status, 409);
    assert.equal(loser.body.noOrder, true);
  } finally {
    resume.resolve();
  }
  assert.equal((await winner).body.state, "ready");
  assert.equal(orders.length, 1);
  assert.equal(reservations.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(keys[0].status, "reserved");
  assert.equal((await send()).body.state, "ready");
});

test("falha da consulta devolve 503 sem expor o erro nem modificar o inventário", async (t) => {
  paymentFixture();
  t.mock.method(ProductKeyModel, "aggregate", async () => { throw new Error("internal"); });
  const response = await checkCart([input.productId]);
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /internal/);
  assert.equal(keys[0].status, "available");
});

test("limpeza pós-compra só afeta o carrinho correspondente", async t => {
  cartApi(t);
  paymentFixture();
  const [game] = await catalog.getProducts();
  const { clearCart, addItem, completePurchase } = cart.getState();
  clearCart();
  await addItem(game);
  const signature = availability.cartSignature(cart.getState().items);
  completePurchase(signature + "other");
  assert.equal(cart.getState().items.length, 1);
  completePurchase(signature);
  assert.equal(cart.getState().items.length, 0);
});

test("paginação da Shop mantém a ordem e não perde nem repete produtos", () => {
  const products = Array.from({ length: 341 }, (_, id) => ({ id }));
  const { pages } = shopPage(products, 1);
  assert.equal(pages, 15);
  assert.deepEqual(Array.from({ length: pages }, (_, i) => shopPage(products, i + 1).rows).flat(), products);
  assert.equal(shopPage(products.slice(0, 1), 15).current, 1);
  assert.deepEqual(shopPage([], 1).rows, []);
});

test("Shop combina pesquisa e filtros com contagens reais, preço máximo e ordenação", () => {
  const games = [
    { name: "Beta", genre: "RPG", platform: "Epic Games", price: 600, originalPrice: 1200 },
    { name: "Alpha", genre: "RPG", platform: "Steam", price: 8 },
    { name: "Delta", genre: "Action", platform: "Steam", price: 10 },
  ];
  const options = shopOptions(games);
  assert.equal(options.maximum, 600);
  assert.equal(options.categoryOptions[0].count, 3);
  assert.equal(options.genreOptions[0].count, 2);
  const filters = initialFilters(options.maximum);
  assert.equal(shopResults(games, filters, "name-asc", "")[0].name, "Alpha");
  assert.equal(shopResults(games, filters, "price-desc", "")[0].name, "Beta");
  assert.equal(shopResults(games, filters, "price-asc", "")[0].name, "Alpha");
  assert.equal(shopResults(games, filters, "discount", "")[0].name, "Beta");
  Object.assign(filters, { category: "Epic Games", genres: ["RPG"], platforms: ["Epic Games"] });
  assert.equal(shopResults(games, filters, "", "beTA").length, 1);
  assert.equal(shopResults(games, filters, "", "missing").length, 0);
  filters.priceRange = [0, 20];
  assert.equal(shopResults(games, filters, "", "").length, 0);
  for (const price of [0, -1, 0.01, 99.99, 101]) assert.equal(getDiscountPercent(price, 100), null);
});

test("regresso da autenticação aceita apenas caminhos internos", () => {
  for (const path of [null, "//example.invalid", "/\\example.invalid", "/\n/example.invalid", "https://example.invalid"]) {
    assert.equal(safeRedirect(path), "/shop");
  }
  assert.equal(safeRedirect("/checkout"), "/checkout");
});

test("reposição administrativa não reativa um jogo desativado nem guarda parte de um lote em conflito", async () => {
  const { POST } = load("../app/api/admin/products/[id]/keys/route.ts");
  paymentFixture();
  products[0].status = "inactive";
  const request = (values) => POST(new Request("https://example.invalid", {
    method: "POST", body: JSON.stringify({ keys: values }),
  }), { params: Promise.resolve({ id: input.productId }) });
  const first = randomUUID();
  const added = await request([first]);
  assert.equal(added.status, 200);
  assert.equal(keys.length, 2);
  assert.equal(products[0].status, "inactive");
  assert.equal((await request([randomUUID(), first])).status, 409);
  assert.equal(keys.length, 2);
  assert.equal(products[0].status, "inactive");
});

test("cadastro de produto e lote inicial são atómicos, sem preços com frações de cêntimo", async () => {
  const { POST } = load("../app/api/admin/products/route.ts");
  const values = {
    name: "Synthetic", description: "", genre: "RPG", platform: "Steam", salePrice: 1.99, originalPrice: null,
    regionPreset: "GLOBAL", includedCountries: [], excludedCountries: [], image: "", heroImage: "",
    gallery: [], steamAppId: null, keys: [randomUUID()],
  };
  const submit = (data) => POST(new Request("https://example.invalid", {
    method: "POST", body: JSON.stringify(data),
  }));
  assert.equal((await submit({ ...values, salePrice: 1.111 })).status, 400);
  assert.equal((await submit(values)).status, 201);
  assert.equal(products[0].status, "active");
  assert.equal((await submit({ ...values, keys: [randomUUID(), ...values.keys] })).status, 409);
  assert.equal(products.length, 1);
  assert.equal(keys.length, 2);
  assert.equal((await submit({ ...values, keys: [] })).status, 201);
  assert.equal(products[1].status, "inactive");
});


// Eneba Seller. Todos os pedidos GraphQL e as escritas do modelo são simulados.
function sellerFixture() {
  const env = { ENEBA_ENV: "sandbox", ENEBA_AUTH_ID: "synthetic", ENEBA_ALLOW_SANDBOX_CREATION: "true" };
  const remote = {
    id: randomUUID(), name: "Synthetic+", drm: { slug: "steam" },
    isSellable: true, type: { value: "Game" }, regions: [{ code: "GLOBAL" }],
  };
  const game = {
    _id: input.productId, updatedAt: 1, status: "active", type: "Game", source: "manual",
    name: remote.name, salePrice: 1.99, platform: "Steam", regionPreset: "GLOBAL",
    eneba: { ...sandboxSeller, syncEnabled: true, productId: remote.id, status: "pending", actionId: null, auctionId: null },
  };
  const auction = {
    id: randomUUID(), product: remote,
    price: { amount: 199, currency: "EUR" }, declaredStock: 1,
    enabled: false, blocked: false, hidden: true, wholesale: false, status: "DISABLED",
  };
  const actionId = randomUUID();
  const api = { state: "COMPLETED", visible: false, mutations: [] };

  async function enebaGraphQL(query, variables) {
    if (query.includes("S_product(")) return { S_product: remote };
    if (query.includes("S_stock(")) {
      if (api.stockUnavailable) throw new Error("HTTP 401");
      return { S_stock: {
        edges: api.visible ? [{ node: auction }] : [],
        pageInfo: { hasNextPage: false, endCursor: null },
      } };
    }
    if (query.includes("S_createAuction(")) {
      api.mutations.push(JSON.parse(JSON.stringify(variables.input)));
      api.visible = true;
      if (api.timeout) throw new Error("timeout");
      return { S_createAuction: { success: true, auctionId: auction.id, actionId } };
    }
    if (query.includes("A_action(")) {
      assert.equal(variables.actionId, actionId);
      return { A_action: api.state === null ? null : { id: actionId, state: api.state } };
    }
    throw new Error("Unexpected request");
  }

  const model = {
    findById: () => structuredClone(game),
    exists: () => api.otherClaim,
    findOneAndUpdate(filter, change, options) {
      assert.equal(options.writeConcern.w, "majority");
      if (!sift(filter)(game)) return null;
      if (api.failSavingIds && change.$set["eneba.actionId"]) throw new Error("lost write");
      for (const [path, value] of Object.entries(change.$set)) game.eneba[path.split(".")[1]] = value;
      game.updatedAt++;
      return structuredClone(game);
    },
    updateOne(...args) {
      return Promise.resolve({ matchedCount: Number(Boolean(model.findOneAndUpdate(...args))) });
    },
  };
  const modules = {
    "server-only": {}, "./client": { enebaGraphQL }, "@/src/lib/eneba/client": { enebaGraphQL },
    "@/src/lib/mongodb": { connectDB() {} }, "@/src/models/product": { ProductModel: model },
    "./declaration": {},
    "@/src/lib/inventory/availability": load("../src/lib/inventory/availability.ts"),
    "@/src/utils/regionNormalizer": load("../src/utils/regionNormalizer.ts"),
    "./account": sellerAccount,
    "../../../scripts/eneba-catalog-plan.mjs": { identity: () => assert.fail() },
    "./searchCatalog": { searchEnebaCatalog: () => [remote] },
  };
  for (const name of ["stock", "reconcile", "createAuction", "syncNewProduct"]) {
    modules["./" + name] = route("../src/lib/eneba/" + name + ".ts", env, modules);
  }
  const sync = (options) => modules["./syncNewProduct"].syncNewProductToEneba(game._id, options);
  return { api, game, remote, auction, env, sync };
}

test("Eneba bloqueia anúncios importados, antigos e de outra conta ou ambiente", async () => {
  for (const change of [{ accountRef: "foreign" }, { environment: "production" },
    { imported: true }, { environment: undefined, accountRef: undefined }]) {
    const { sync, game, api } = sellerFixture();
    Object.assign(game.eneba, change);
    assert.equal((await sync()).status, "needs_review");
    assert.equal(api.mutations.length, 0);
  }
});

test("Eneba só envia preço em cêntimos e stock elegível, sem chaves nem venda ativa", async () => {
  const { sync, game, api, remote } = sellerFixture();
  keys.push({ ...keys[0], reservationItemId: new ObjectId() }, { ...keys[0], deliveredAt: new Date() });
  assert.equal((await sync()).status, "published");
  assert.ok(game.eneba.lastSyncedAt);
  assert.deepEqual(api.mutations, [{
    productId: remote.id, enabled: false, wholesale: false, declaredStock: 1,
    price: { amount: 199, currency: "EUR" },
  }]);
});

test("Sandbox exige autorização explícita e não aceita produção nem stock esgotado", async () => {
  const { sync, env, api } = sellerFixture();
  delete env.ENEBA_ALLOW_SANDBOX_CREATION;
  assert.equal((await sync()).status, "pending");
  env.ENEBA_ALLOW_SANDBOX_CREATION = "true";
  env.VERCEL_ENV = "production";
  await assert.rejects(sync());
  env.VERCEL_ENV = "preview";
  keys.length = 0;
  assert.equal((await sync()).status, "pending");
  assert.equal(api.mutations.length, 0);
});

test("região LATAM exata dispensa confirmação, mas exclusões exigem revisão", () => {
  const { getRegionMatch } = load("../src/utils/regionNormalizer.ts");
  assert.equal(getRegionMatch({ regionPreset: "LATAM" }, ["latam"]), "match");
  assert.equal(getRegionMatch({ regionPreset: "LATAM", excludedCountries: ["BR"] }, ["latam"]), "review");
  assert.equal(getRegionMatch({ regionPreset: "CUSTOM", includedCountries: ["MX"] }, ["Mexico"]), "match");
  assert.equal(getRegionMatch({ regionPreset: "GLOBAL" }, ["ROW"]), "review");
});

test("confirmação regional não permite trocar jogo, edição, DRM, tipo ou região incompatível", async () => {
  const { sync, api, game, remote } = sellerFixture();
  game.regionPreset = "EU";
  remote.regions = [{ code: "Europe" }];
  const { review } = await sync();
  assert.ok(review);
  for (const delta of [
    { type: { value: "DLC" } }, { name: "Synthetic" }, { name: "Synthetic+ Deluxe" },
    { drm: { slug: "origin" } }, { isSellable: false }, { regions: [{ code: "EU" }, { code: "GLOBAL" }] },
  ]) {
    const saved = { ...remote };
    Object.assign(remote, delta);
    assert.equal((await sync({ confirmRegion: true, review })).status, "pending");
    Object.assign(remote, saved);
  }
  game.updatedAt++;
  assert.equal((await sync({ confirmRegion: true, review })).status, "pending");
  assert.equal(api.mutations.length, 0);
  assert.equal((await sync({ confirmRegion: true, review: (await sync()).review })).status, "published");
});

test("cadastro pendente sem seleção permite escolha posterior e consulta não cria", async () => {
  const { sync, game, remote, api } = sellerFixture();
  game.eneba.productId = null;
  assert.equal((await sync()).candidates[0].id, remote.id);
  await sync({ checkOnly: true, productId: remote.id });
  assert.equal(api.mutations.length, 0);
  assert.equal((await sync({ productId: remote.id })).status, "published");
});

test("criações concorrentes, ação pendente e consultas repetidas usam uma só mutação", async () => {
  const { sync, api, game } = sellerFixture();
  api.state = "NEW";
  await Promise.all([sync(), sync()]);
  assert.equal(game.eneba.status, "creating");
  assert.equal((await sync()).status, "creating");
  api.state = "COMPLETED";
  assert.equal((await sync()).status, "published");
  assert.equal((await sync()).status, "published");
  assert.equal(api.mutations.length, 1);
});

test("ação falhada não publica nem repete a criação", async () => {
  const { sync, api } = sellerFixture();
  api.state = "FAILED";
  assert.equal((await sync()).status, "failed");
  assert.equal((await sync()).status, "failed");
  assert.equal(api.mutations.length, 1);
});

test("ação expirada requer confirmação por ID, produto, estado, stock e preço em S_stock", async () => {
  const { sync, api, auction } = sellerFixture();
  api.state = "NEW";
  await sync();
  api.state = null;
  api.visible = false;
  assert.equal((await sync()).status, "needs_review");
  api.visible = true;
  for (const delta of [
    { id: randomUUID() }, { product: { ...auction.product, id: randomUUID() } },
    { price: { amount: 199, currency: "USD" } }, { declaredStock: 2 },
    { enabled: true }, { blocked: true }, { wholesale: true }, { status: "REJECTED" },
  ]) {
    const saved = { ...auction };
    Object.assign(auction, delta);
    assert.equal((await sync()).status, "needs_review");
    Object.assign(auction, saved);
  }
  assert.equal((await sync()).status, "published");
  assert.equal(api.mutations.length, 1);
});

test("timeout e falha ao guardar IDs exigem revisão sem associar anúncios por nome", async () => {
  for (const failure of ["timeout", "failSavingIds"]) {
    const { sync, api, game } = sellerFixture();
    api[failure] = true;
    assert.equal((await sync()).status, "needs_review");
    assert.equal((await sync()).status, "needs_review");
    assert.equal(game.eneba.auctionId, null);
    assert.equal(api.mutations.length, 1);
  }
});

test("consulta falhada, anúncio existente ou outra associação local impedem a criação", async () => {
  const { sync, api, game } = sellerFixture();
  api.stockUnavailable = true;
  await assert.rejects(sync());
  assert.equal(game.eneba.status, "pending");
  api.stockUnavailable = false;
  api.visible = true;
  await sync();
  api.visible = false;
  api.otherClaim = true;
  await sync();
  assert.equal(api.mutations.length, 0);
});

test("cliente Eneba recusa credenciais de outro ambiente e bloqueia stock só com callbacks ativos", async () => {
  const { env, account } = productionFixture();
  const { enebaGraphQL } = route("../src/lib/eneba/client.ts", env, {
    "server-only": {}, "./account": account,
  }, { fetch: () => assert.fail("Unexpected external request") });
  env.ENEBA_CLIENT_ID = randomUUID();
  await assert.rejects(enebaGraphQL("mutation SetStock { example }"), /mutation disabled/);
  await assert.rejects(enebaGraphQL("query { __typename }"), /Invalid production client/);
  env.ENEBA_ENV = "sandbox";
  await assert.rejects(enebaGraphQL("query { __typename }"), /restricted to sandbox/);
  env.VERCEL_ENV = "preview";
  await assert.rejects(enebaGraphQL("query { __typename }"), /credentials/);
});

test("cliente Eneba só repete queries em 401 e recusa redirecionamentos", async () => {
  const env = { ENEBA_ENV: "sandbox", ENEBA_AUTH_ID: randomUUID(), ENEBA_AUTH_SECRET: randomUUID() };
  let requests = 0;
  const { enebaGraphQL } = route("../src/lib/eneba/client.ts", env, { "server-only": {}, "./account": sellerAccount }, {
    AbortSignal, URLSearchParams,
    fetch: async (url, options) => {
      assert.equal(new URL(url).hostname, "api-sandbox.eneba.com");
      assert.equal(options.redirect, "error");
      if (url.endsWith("/token")) return Response.json({ access_token: randomUUID(), expires_in: 300 });
      requests++;
      return new Response(null, { status: 401 });
    },
  });
  await assert.rejects(enebaGraphQL("mutation Example { example }"), /401/);
  assert.equal(requests, 1);
  await assert.rejects(enebaGraphQL("query { __typename }"), /401/);
  assert.equal(requests, 3);
});

test("ação concluída sem confirmação de stock e falha de leitura preservam os dois IDs", async () => {
  const { sync, game, api } = sellerFixture();
  api.state = "NEW";
  await sync();
  const { actionId, auctionId } = game.eneba;
  api.state = "COMPLETED";
  api.stockUnavailable = true;
  await assert.rejects(sync());
  api.stockUnavailable = false;
  api.visible = false;
  assert.equal((await sync()).status, "needs_review");
  assert.equal(game.eneba.actionId, actionId);
  assert.equal(game.eneba.auctionId, auctionId);
  assert.equal(game.eneba.lastSyncedAt, undefined);
  api.visible = true;
  assert.equal((await sync()).status, "published");
  assert.equal(api.mutations.length, 1);
});

test("rota de sincronização recusa utilizador sem permissão e JSON inválido sem iniciar criação", async () => {
  let isAdmin = false;
  let calls = 0;
  const { POST } = route("../app/api/admin/products/[id]/eneba/sync/route.ts", {}, {
    "next/server": { NextResponse: Response },
    "@/src/lib/admin/acess": { getAdminAccess: () => ({ isAdmin }) },
    "@/src/lib/eneba/syncNewProduct": { syncNewProductToEneba: () => { calls++; } },
  });
  const send = (body) => POST(new Request("https://example.invalid", {
    method: "POST", headers: { "Content-Type": "application/json" }, body,
  }), { params: Promise.resolve({ id: input.productId }) });
  assert.equal((await send("{}")).status, 403);
  isAdmin = true;
  assert.equal((await send("{")).status, 400);
  assert.equal((await send('{"enabled":true}')).status, 400);
  assert.equal(calls, 0);
});

test("cadastro local com Eneba sem candidato guarda opção pendente e chaves no inventário", async () => {
  const { POST } = load("../app/api/admin/products/route.ts");
  const response = await POST(new Request("https://example.invalid", {
    method: "POST", body: JSON.stringify({
      name: "Synthetic", description: "", genre: "RPG", platform: "Steam", salePrice: 1.99, originalPrice: null,
      regionPreset: "GLOBAL", includedCountries: [], excludedCountries: [], image: "", heroImage: "",
      gallery: [], steamAppId: null, keys: [randomUUID()], eneba: { syncEnabled: true, productId: null },
    }),
  }));
  assert.equal(response.status, 201);
  const data = await response.json();
  assert.equal(data.keysSaved, 1);
  assert.deepEqual(data.eneba, { syncEnabled: true, productId: null, status: "pending" });
  assert.equal(data.keys, undefined);
  assert.equal(products[0].eneba.status, "pending");
});

const callbacks = load("../src/lib/eneba/callbacks.ts");

function callbackFixture() {
  const market = products.map(p => {
    p.eneba = { ...sandboxSeller, auctionId: randomUUID(), status: "published", syncEnabled: true };
    return { auctionId: p.eneba.auctionId, keyCount: keys.filter(k => String(k.productId) === String(p._id)).length,
      price: { amount: Math.round(p.salePrice * 100), currency: "EUR" } };
  });
  const id = randomUUID();
  const send = (action, orderId = id, originalOrderId = null, auctions = market) =>
    callbacks.processCallback(callbacks.callbackSchema.parse({ action, orderId, originalOrderId, auctions }), sandboxSeller.accountRef);
  return { send, id, market };
}

function productionFixture() {
  const env = {
    ENEBA_ENV: "production", VERCEL_ENV: "production",
    MONGODB_URI: "mongodb+srv://sample.mongodb.net/commercial",
    ENEBA_AUTH_ID: randomUUID(), ENEBA_AUTH_SECRET: randomUUID(),
    ENEBA_CALLBACK_TOKEN: randomUUID(), ENEBA_CALLBACKS_ENABLED: "true",
    BETTER_AUTH_URL: "https://example.invalid",
  };
  const account = route("../src/lib/eneba/account.ts", env, {});
  return { env, account, seller: account.productionSeller() };
}

test("Production exige configuração explícita, conta, cluster e base isolados", () => {
  const { env, account, seller } = productionFixture();
  for (const change of [{ VERCEL_ENV: "preview" }, { ENEBA_ENV: "sandbox" },
    { ENEBA_AUTH_ID: "" }, { ENEBA_AUTH_SECRET: "" },
    { MONGODB_URI: "mongodb+srv://sample.mongodb.net/neonkeys-staging" }]) {
    assert.throws(() => account.productionSeller({ ...env, ...change }));
  }
  const link = { ...seller, productId: randomUUID(), auctionId: randomUUID() };
  assert.equal(account.canActivateImport(link), true);
  assert.equal(account.canActivateImport({ ...link, auctionId: "demo-example" }), false);
  assert.equal(account.canActivateImport({ ...link, accountRef: "foreign" }), false);
  const preview = route("../src/lib/eneba/account.ts", { VERCEL_ENV: "preview", ENEBA_ENV: "sandbox" }, {});
  const detached = { ...link, imported: true, syncEnabled: false, status: "unpublished" };
  assert.equal(preview.canActivateImport(detached), true);
  assert.equal(preview.canActivateImport({ ...detached, environment: "sandbox" }), false);
  assert.equal(preview.canActivateImport({ ...detached, syncEnabled: true }), false);
  assert.equal(preview.canActivateImport({ ...detached, auctionId: "demo-pilot" }), false);
  assert.equal(account.canActivateImport({ ...detached, accountRef: "b".repeat(64) }), false);
});

test("consulta comercial cruza retenções da Eneba e reservas locais sem escrever", async () => {
  const { env, account, seller } = productionFixture();
  const local = { _id: new ObjectId(input.productId), status: "inactive",
    eneba: { ...seller, auctionId: randomUUID(), productId: randomUUID(), commercialApproved: true, syncEnabled: false } };
  let held = null, owners = 1, reads = 0;
  const db = { databaseName: seller.database, collection(name) {
    if (name === "products") return {
      findOne: query => {
        assert.equal(query._id.toString(), input.productId);
        assert.equal(query["eneba.accountRef"], seller.accountRef);
        return local;
      },
      countDocuments: () => owners,
    };
    return { findOne(filter, options) {
      assert.equal(filter.productId, local._id);
      assert.equal(filter.status, "reserved");
      assert.deepEqual(options.projection, { _id: 1 });
      return held === name ? { _id: 1 } : null;
    } };
  } };
  const { syncNewProductToEneba } = route("../src/lib/eneba/syncNewProduct.ts", env, {
    "server-only": {}, "./account": account, "@/src/lib/mongodb": { getDb: () => db },
    "./declaration": load("../src/lib/eneba/declaration.ts"),
    "./stock": { readListing: async link => {
      reads++;
      return { id: link.auctionId, enabled: false, status: "INACTIVE", onHand: 0,
        onHold: 0, unitsSold: 0, declaredStock: null };
    } },
    "@/src/models/product": {}, "@/src/lib/inventory/availability": {}, "./reconcile": {},
    "./searchCatalog": {}, "./createAuction": {}, "@/src/lib/eneba/client": {}, "@/src/utils/regionNormalizer": {},
  });
  const inspect = () => syncNewProductToEneba(input.productId, { checkOnly: true });
  for (held of [null, "inventoryreservations", "productkeys"]) {
    const { inspection } = await inspect();
    assert.equal(inspection.localReservationsPending, held !== null);
    assert.equal(inspection.auctionId, local.eneba.auctionId);
    assert.equal(inspection.declaredStock, null);
    assert.equal(inspection.syncEnabled, false);
  }
  owners = 2;
  assert.equal((await inspect()).inspection, undefined);
  assert.equal(reads, 3);
});

test("callback Production verifica o anúncio do vendedor, independentemente do preço local", async () => {
  const { env, account, seller } = productionFixture();
  const game = { _id: new ObjectId(input.productId), source: "manual", type: "Game", status: "active",
    salePrice: 42, eneba: { ...seller, imported: true, commercialApproved: true, referenceCents: 1300,
      auctionId: randomUUID(), status: "published", syncEnabled: true } };
  products.push(game);
  const db = { ...fakeDb, databaseName: "neonkeys-staging" };
  const service = route("../src/lib/eneba/callbacks.ts", env, {
    "server-only": {}, "./account": account, "@/src/lib/mongodb": { connectDB: () => db },
    "@/src/models/product": { ProductModel }, "@/src/models/productKey": { ProductKeyModel },
    "@/src/models/inventoryReservation": { InventoryReservationModel },
    "@/src/lib/inventory/reservations": inventory,
  });
  const { POST } = route("../app/api/eneba/declared-stock/route.ts", env, {
    "@/src/lib/eneba/account": account, "next/server": { NextResponse: Response },
    "@/src/lib/eneba/callbacks": service,
  });
  const send = (amount, token = env.ENEBA_CALLBACK_TOKEN) => POST(new Request(env.BETTER_AUTH_URL + "/api/eneba/declared-stock", {
    method: "POST", headers: { authorization: "Bearer " + token },
    body: JSON.stringify({ action: "RESERVE", orderId: randomUUID(), auctions: [{
      auctionId: game.eneba.auctionId, keyCount: 1, price: { amount, currency: "EUR" },
    }] }),
  }));
  assert.equal((await send(1300, randomUUID())).status, 401);
  delete env.ENEBA_CALLBACKS_ENABLED;
  assert.equal((await send(1300)).status, 401);
  env.ENEBA_CALLBACKS_ENABLED = "true";
  assert.equal((await send(1300)).status, 503);
  assert.equal(receipts.length, 0);
  db.databaseName = seller.database;
  assert.equal((await (await send(1299)).json()).success, false);
  assert.equal((await (await send(1300)).json()).success, true);
  assert(receipts.every(r => r._id.startsWith("production:" + seller.accountRef + ":")));
});

test("cron Eneba só executa a fila com autenticação e opção explícita", async () => {
  const { env } = productionFixture();
  env.CRON_SECRET = randomUUID();
  let calls = 0;
  const { GET } = route("../app/api/cron/inventory/expire/route.ts", env, {
    "@/src/lib/payments/stripe": { livePayments: () => false },
    "@/src/lib/payments/paymentIntent": { reconcilePaymentBatch: async () => assert.fail() },
    "@/src/lib/inventory/reservations": { recoverExpiredReservations: async () => ({ failed: 0 }) },
    "@/src/lib/eneba/stockQueue": { processStockQueue: () => ({ failed: calls++ }) },
  });
  const url = "https://example.invalid/";
  const request = new Request(url, { headers: { authorization: "Bearer " + env.CRON_SECRET } });
  assert.equal((await GET(new Request(url))).status, 401);
  assert.equal((await GET(request)).status, 200);
  assert.equal(calls, 0);
  env.ENEBA_STOCK_SYNC_ENABLED = "true";
  env.ENEBA_CALLBACKS_ENABLED = "false";
  assert.equal((await GET(request)).status, 404);
  assert.equal(calls, 0);
  env.ENEBA_CALLBACKS_ENABLED = "true";
  assert.equal((await GET(request)).status, 200);
  assert.equal((await GET(request)).status, 503);
  assert.equal(calls, 2);
});

test("GET de Rustler ignora parâmetros adicionais e explica erros locais antes do OAuth", async () => {
  const id = "70a72fe2-1ef6-11f1-be18-3eccd533dabb";
  const url = "https://www.neon-keys.com/api/admin/eneba/test?auctionId=";
  const env = { VERCEL: "1", VERCEL_ENV: "production", ENEBA_ENV: "production" };
  const calls = [];
  let session = "anonymous";
  const { GET } = route("../app/api/admin/eneba/test/route.ts", env, {
    "next/server": { NextResponse: Response },
    "@/src/lib/admin/acess": { getAdminAccess: async () => {
      if (session === "unavailable") throw new Error("private");
      return { isAdmin: session === "admin" };
    } },
    "@/src/lib/eneba/client": { inspectSellerAccess: async value => {
      calls.push(value);
      return { success: true };
    } },
  });
  const run = value => GET(new Request(url + value));
  async function rejected(value, status, step) {
    const response = await run(value);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const body = await response.json();
    assert.equal(body.success, false);
    assert.equal(body.step, step);
    assert(body.error && !body.error.includes("private"));
  }
  await rejected(id, 403, "session");
  session = "unavailable";
  await rejected(id, 503, "session");
  session = "admin";
  env.VERCEL_ENV = "preview";
  await rejected(id, 404, "environment");
  env.VERCEL_ENV = "production";
  for (const value of ["", "invalid", id + "&auctionId=" + id, id + "&auctionId=" + randomUUID()]) {
    await rejected(value, 400, "validation");
  }
  assert.deepEqual(calls, []);
  for (const value of [id, id + "&utm_source=chatgpt.com", id + "&_rsc=sample", id.toUpperCase() + "%20"]) {
    assert.equal((await run(value)).status, 200);
  }
  assert.deepEqual(calls, [id, id, id, id]);
});

test("sonda de Production autentica de novo e só consulta a listagem e o anúncio do administrador", async () => {
  const { env, account } = productionFixture();
  Object.assign(env, promoted, { ENEBA_CLIENT_ID: randomUUID() });
  const token = randomUUID();
  const id = randomUUID();
  let admin = false;
  let deny = "";
  let remoteId = id;
  const calls = [];
  const requestId = randomUUID();
  const samples = [];
  const client = route("../src/lib/eneba/client.ts", env, {
    "server-only": {}, "./account": account,
    // Simular a identificação do cliente público sem carregar o .env.
    "node:crypto": { createHash: () => ({ update: () => ({ digest: () =>
      "0a46b003b11ef18ab3985aac7a2d66e9b7aab44b87bc836ed1cfbe9ac0342f3a" }) }) },
  }, { AbortSignal, URLSearchParams, fetch: async (url, options) => {
    assert.equal(options.redirect, "error");
    if (url === "https://user.eneba.com/oauth/token") {
      calls.push("oauth");
      return Response.json({ access_token: token, expires_in: 300, token_type: "bearer" });
    }
    assert.equal(url, "https://api.eneba.com/");
    assert.equal(options.headers.Authorization, "Bearer " + token);
    const { query, variables } = JSON.parse(options.body);
    assert.match(query, /^query /);
    assert.doesNotMatch(query, /mutation|S_keys|P_/i);
    calls.push(query);
    if (deny) return new Response(deny + " " + token, { status: 403, headers: {
      "content-type": "text/html", "cf-ray": "aabbccdd00112233-LIS", "x-request-id": requestId,
      "set-cookie": "private=" + token,
    } });
    if (query.includes("__typename")) return Response.json({ data: { __typename: "Query" } });
    if (query.includes("stockId")) assert.equal(variables.id, id);
    return Response.json({ data: { S_stock: { pageInfo: { hasNextPage: true },
      edges: [{ node: { id: remoteId, status: "INACTIVE", enabled: false, declaredStock: null, private: token } }] } } });
  } });
  const { GET } = route("../app/api/admin/eneba/test/route.ts", env, {
    "next/server": { NextResponse: Response }, "@/src/lib/eneba/client": client,
    "@/src/lib/admin/acess": { getAdminAccess: () => ({ isAdmin: admin }) },
  }, { AbortSignal, fetch: async (url, options) => {
    samples.push({ url, options });
    if (samples.length > 1) throw new Error("unavailable");
    return Response.json({ ip: "192.0.2.1" });
  } });
  const run = (value = id) => GET(new Request("https://example.invalid/api/admin/eneba/test?auctionId=" + value));
  assert.equal((await run()).status, 403);
  admin = true;
  assert.equal((await run("invalid")).status, 400);
  env.VERCEL_ENV = "preview";
  assert.equal((await run()).status, 404);
  env.VERCEL_ENV = "production";
  assert.equal(calls.length, 0);
  const response = await run();
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await response.json(), { success: true, completed: ["oauth", "graphql", "listings", "auction"],
    listings: { sampled: 1, more: true }, auction: { id, status: "INACTIVE", enabled: false, declaredStock: null } });
  assert.equal(calls.length, 4);
  remoteId = randomUUID();
  assert.equal((await (await run()).json()).outcome, "not-found-or-ambiguous");
  for (deny of ["Forbidden", "IP address is not allowed"]) {
    const result = await run();
    assert.equal(result.status, 502);
    const { error, upstream, ...report } = await result.json();
    assert(error && !error.includes(token));
    assert(!JSON.stringify(upstream).includes(token));
    assert.equal(upstream.message, deny);
    assert.equal(upstream.requestId, requestId);
    assert.equal(upstream.cfRay, "aabbccdd00112233-LIS");
    assert.equal(upstream.format, "html");
    assert.equal(upstream.reportedIp, null);
    assert(Number.isFinite(Date.parse(upstream.at)));
    assert.deepEqual(report, { success: false, completed: ["oauth"], step: "graphql", http: 403,
      outcome: deny === "Forbidden" ? "inconclusive" : "ip-denied", evidence: deny === "Forbidden" ? null : deny });
  }
  assert.equal(calls.filter(v => v === "oauth").length, 4);
  assert.equal(samples.length, 0);
  deny = "<h1>Forbidden</h1> Your IP address <strong>192.0.2.2</strong> is not on the allowlist";
  const report = await (await run(id + "&egress=1")).json();
  assert.equal(report.outcome, "ip-denied");
  assert.equal(report.upstream.reportedIp, "192.0.2.2");
  assert.equal(report.upstream.mentionsIpList, true);
  assert.equal(report.sampledEgressIp, "192.0.2.1");
  assert.equal(samples[0].url, "https://api64.ipify.org?format=json");
  assert.equal(samples[0].options.credentials, "omit");
  assert.equal(samples[0].options.redirect, "error");
  assert.equal(samples[0].options.headers, undefined);
  assert.equal(samples[0].options.body, undefined);
  deny = "Forbidden. Review your IP allowlist settings.";
  const other = await (await run(id + "&egress=1")).json();
  assert.equal(other.outcome, "inconclusive");
  assert.equal(other.upstream.mentionsIpList, true);
  assert.equal(other.sampledEgressIp, null);
  assert.equal(other.http, 403);
});

test("Preview permite apenas a consulta fixa de administrador e não expõe o token nem respostas externas", async () => {
  const env = { VERCEL: "1", VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "testes", ENEBA_ENV: "sandbox" };
  const origin = "https://example.invalid";
  const request = new Request(origin, { method: "POST", headers: { origin } });
  let admin = false;
  let calls = 0;
  let response;
  const { POST } = route("../app/api/admin/eneba/test/route.ts", env, {
    "next/server": { NextResponse: Response },
    "@/src/lib/admin/acess": { getAdminAccess: () => ({ isAdmin: admin }) },
    "@/src/lib/eneba/client": {},
  }, { AbortSignal, fetch: async (url, options) => {
    calls++;
    assert.equal(url, "https://api.eneba.com/");
    assert.equal(options.redirect, "error");
    assert.match(JSON.parse(options.body).query, /^query PreviewAccess \{ S_stock\(first: 1\)/);
    assert.equal(options.headers.Authorization, "Bearer " + env.ENEBA_PREVIEW_PROBE_TOKEN);
    return response;
  } });
  assert.equal((await POST(request)).status, 404);
  env.ENEBA_PREVIEW_PROBE_TOKEN = randomUUID();
  assert.equal((await POST(request)).status, 403);
  admin = true;
  assert.equal((await POST(new Request(origin))).status, 403);
  env.VERCEL_ENV = "production";
  assert.equal((await POST(request)).status, 404);
  env.VERCEL_ENV = "preview";
  assert.equal(calls, 0);
  for (const [status, message, outcome] of [[401, "unauthorized", "inconclusive"],
    [403, "IP address is not allowed", "ip-denied"], [200, "forbidden", "inconclusive"]]) {
    response = Response.json({ errors: [{ message }], private: env.ENEBA_PREVIEW_PROBE_TOKEN }, { status });
    assert.deepEqual(await (await POST(request)).json(), { http: status, outcome });
  }
  response = Response.json({ data: { S_stock: { pageInfo: { hasNextPage: false } } } });
  assert.deepEqual(await (await POST(request)).json(), { http: 200, outcome: "ok" });
});

test("piloto comercial verifica a identidade e recusa anúncio ativo, retenções e pré-vendas", () => {
  const { verifyListing } = load("../src/lib/eneba/stock.ts");
  const product = { id: randomUUID(), name: "Sample", isSellable: true, releasedAt: "2001-01-01",
    type: { value: "GAME" }, drm: { slug: "steam" }, regions: [{ code: "global" }] };
  const a = { id: randomUUID(), product, price: { amount: 1099, currency: "EUR" },
    enabled: false, blocked: false, hidden: false, status: "INACTIVE", countryPrices: [], onHand: 0, onHold: 0 };
  const link = { auctionId: a.id, productId: product.id, referenceCents: 1099,
    identity: JSON.stringify(["sample", "steam", "GAME", ["global"]]) };
  assert.doesNotThrow(() => verifyListing(a, link, true));
  for (const [amount, currency, valid] of [[1100, "EUR", true], [1099, "EUR", true],
    [1098, "EUR", false], [1100, "USD", false]]) {
    const listing = { ...a, countryPrices: [{ country: "PT", price: { amount, currency } }] };
    if (valid) assert.doesNotThrow(() => verifyListing(listing, link, true));
    else assert.throws(() => verifyListing(listing, link, true));
  }
  for (const change of [{ enabled: true }, { status: "ACTIVE" }, { onHand: 1 }, { onHold: 1 },
    { blocked: true }, { id: randomUUID() }, { wholesale: true }, { countryPrices: [{}] },
    { product: { ...product, name: "Other" } }, { product: { ...product, releasedAt: "2999-01-01" } }]) {
    assert.throws(() => verifyListing({ ...a, ...change }, link, true));
  }
});

test("declaração manual começa a zero, recupera resposta perdida e permite reversão sem duplicação", async () => {
  const { env, account, seller } = productionFixture();
  const id = randomUUID();
  env.ENEBA_PROD_AUCTION_ID = id;
  const doc = { _id: "local", type: "Game", source: "manual", updatedAt: new Date(), status: "inactive",
    eneba: { ...seller, auctionId: id, productId: randomUUID(), imported: true, commercialApproved: true,
      syncEnabled: false, status: "unpublished" } };
  let reserved = true;
  const store = {
    find: filter => ({ limit: () => ({ toArray: () => sift(filter)(doc) ? [structuredClone(doc)] : [] }) }),
    countDocuments: () => 1,
    updateOne(filter, change) {
      if (!sift(filter)(doc)) return { matchedCount: 0 };
      for (const [k,v] of Object.entries(change.$set)) {
        if (k === "updatedAt") doc.updatedAt = v;
        else doc.eneba[k.slice(6)] = v;
      }
      if (change.$unset) delete doc.eneba.declarationIntent;
      return { matchedCount: 1 };
    },
  };
  const db = { databaseName: seller.database, collection: name => name === "products" ? store :
    { findOne: () => reserved } };
  const writes = [];
  let declaredStock = null;
  const service = route("../src/lib/eneba/declaration.ts", env, {
    "server-only": {}, "./account": account, "@/src/lib/mongodb": { getDb: () => db },
    "./client": { enebaGraphQL: async () => ({ P_apiCallbacks: ["RESERVATION", "PROVISION", "CANCELLATION"]
      .map(t => ({ type: "DECLARED_STOCK_" + t, url: env.BETTER_AUTH_URL + "/api/eneba/declared-stock" })) }) },
    "./registerCallback": {}, "./stock": { readListing: async () => ({ declaredStock }) },
    "./stockQueue": { writeDeclaration: async (target, value) => {
      assert.equal(target, id);
      writes.push(value);
      if (writes.length > 1) declaredStock = value;
      throw new Error("timeout");
    } },
  });
  const run = op => { env.ENEBA_PROD_OPERATION = op; return service.manageDeclaration(op, id); };
  await assert.rejects(run("zero"), /reservations/);
  assert.equal(writes.length, 0);
  reserved = false;
  await assert.rejects(run("zero"), /timeout/);
  await assert.rejects(run("zero"), /Unexpected/);
  assert.deepEqual(writes, [0]);
  declaredStock = 0;
  assert.equal((await run("reconcile")).declaredStock, 0);
  assert.equal(doc.eneba.syncEnabled, false);
  assert.equal((await run("rollback")).declaredStock, null);
  assert.deepEqual(writes, [0, null]);
  assert.equal(doc.eneba.status, "unpublished");
  assert.equal((await run("zero")).declaredStock, 0);
  assert.equal((await run("link")).linked, true);
  assert.equal(doc.eneba.syncEnabled, true);
  assert.equal(doc.status, "inactive");
  await assert.rejects(run("rollback"), /without sync/);
});

test("Eneba usa três dias úteis UTC, sem renovar a reserva", () => {
  assert.equal(callbacks.reservationDeadline(new Date("2026-12-18T18:11:10Z")).toISOString(), "2026-12-23T18:11:10.000Z");
  assert.equal(callbacks.reservationDeadline(new Date("2026-12-19T18:11:10Z")).toISOString(), "2026-12-23T18:11:10.000Z");
});

test("lote Eneba com dois anúncios e três unidades repete por ambos os IDs sem nova entrega", async () => {
  paymentFixture().addProduct();
  const { send, id, market } = callbackFixture();
  const alias = randomUUID();
  assert.ok((await send("RESERVE")).success);
  const deadlines = reservations.map(r => +r.expiresAt);
  assert.ok((await send("RESERVE", alias, id, [...market].reverse())).success);
  assert.deepEqual(reservations.map(r => +r.expiresAt), deadlines);
  assert.equal(reservations.length, 2);
  assert.equal(keys.filter(k => k.status === "reserved").length, 3);
  assert.equal((await send("RESERVE", id, null, [market[0]])).success, false);
  await assert.rejects(send("PROVIDE", alias, randomUUID()));
  const [a, b] = await Promise.all([send("PROVIDE", alias), send("PROVIDE", id)]);
  assert.deepEqual(a.auctions, b.auctions);
  assert.equal(a.orderId, alias);
  assert.equal(new Set(a.auctions.flatMap(row => row.keys.map(key => key.value))).size, 3);
  await Promise.all([send("CANCEL", alias), send("CANCEL", id)]);
  assert.ok(keys.every(k => k.status === "delivered"));
  assert.equal(queueChanges.length, 4);
  await assert.rejects(send("PROVIDE"));
});

test("Eneba recusa o lote completo por falta de stock, preço errado ou duplicação", async () => {
  paymentFixture().addProduct();
  const { send, market } = callbackFixture();
  assert.throws(() => send("RESERVE", randomUUID(), null, [market[0], market[0]]));
  market[0].price.amount++;
  assert.equal((await send("RESERVE", randomUUID())).success, false);
  market[0].price.amount--;
  const removed = keys.pop();
  assert.equal((await send("RESERVE")).success, false);
  keys.push(removed);
  assert.equal((await send("RESERVE")).success, false);
  assert.equal(reservations.length, 0);
  assert.equal(queueChanges.length, 0);
  assert.ok(keys.every(k => k.status === "available"));
});

test("rollback no segundo anúncio reverte reservas, pedido e fila", async t => {
  paymentFixture().addProduct();
  const { send } = callbackFixture();
  const save = ProductModel.updateOne;
  t.mock.method(ProductModel, "updateOne", async (...args) => {
    if (queueChanges.length) throw new Error("transaction failure");
    return save(...args);
  });
  await assert.rejects(send("RESERVE"), /transaction failure/);
  assert.equal(receipts.length + reservations.length + queueChanges.length, 0);
  assert.ok(keys.every(k => k.status === "available"));
});

test("Stripe e Eneba disputam a última chave no simulador transacional", async () => {
  const pay = paymentFixture();
  const { send } = callbackFixture();
  const [stripe, reserve] = await Promise.all([pay.send(), send("RESERVE")]);
  assert.equal(Number(stripe.status === 200) + Number(reserve.success), 1);
  assert.equal(reservations.length, 1);
  assert.equal(keys[0].status, "reserved");
  assert.equal(queueChanges.length, 1);
});

test("dois RESERVE concorrentes, repetição e cancelamento em paralelo", async () => {
  paymentFixture();
  const { send, id } = callbackFixture();
  const [a, b, replay] = await Promise.all([send("RESERVE"), send("RESERVE", randomUUID()), send("RESERVE", randomUUID(), id)]);
  assert.equal(a.success, true);
  assert.equal(b.success, false);
  assert.equal(replay.success, true);
  await Promise.all([send("CANCEL"), send("CANCEL")]);
  assert.equal(keys[0].status, "available");
  assert.equal(queueChanges.length, 2);
  assert.equal((await send("RESERVE")).success, false);
});

test("CANCEL antecipado bloqueia uma reserva tardia e PROVIDE sem pedido não entrega", async () => {
  paymentFixture();
  const { send } = callbackFixture();
  await assert.rejects(send("PROVIDE"));
  await send("CANCEL");
  assert.equal((await send("RESERVE")).success, false);
  assert.equal(keys[0].status, "available");
  assert.equal(queueChanges.length, 0);
});

test("expiração de uma linha Eneba liberta a encomenda inteira na mesma transação", async () => {
  paymentFixture().addProduct();
  const { send } = callbackFixture();
  await send("RESERVE");
  expire();
  const result = await recoverExpiredReservations({ productId: String(reservations[0].productId) });
  assert.equal(result.released, 1);
  assert.ok(keys.every(k => k.status === "available"));
  assert.equal(queueChanges.length, 4);
  await assert.rejects(send("PROVIDE"));
});

test("reenvio após falha de leitura mantém a entrega original e não volta a retirar stock", async () => {
  paymentFixture();
  const { send } = callbackFixture();
  await send("RESERVE");
  failRead = true;
  await assert.rejects(send("PROVIDE"));
  assert.equal(keys[0].status, "delivered");
  failRead = false;
  assert.equal((await send("PROVIDE")).auctions.length, 1);
  assert.equal(queueChanges.length, 2);
});

test("pagamento Stripe em processamento mantém a reserva e só a entrega altera a fila", async () => {
  const pay = paymentFixture();
  await pay.send();
  const intent = [...pay.intents.values()][0];
  assert.equal(queueChanges.length, 1);
  intent.status = "processing";
  await pay.action("cancel");
  assert.equal(keys[0].status, "reserved");
  assert.equal(queueChanges.length, 1);
  intent.status = "succeeded";
  intent.amount_received = intent.amount;
  await pay.notify("payment_intent.succeeded");
  await pay.notify("payment_intent.succeeded");
  assert.equal(queueChanges.length, 2);
  assert.equal(keys[0].status, "delivered");
});

function stockFixture() {
  const env = { ENEBA_AUTH_ID: "synthetic", ENEBA_ENV: "sandbox", ENEBA_STOCK_SYNC_ENABLED: "true",
    MONGODB_URI: "mongodb+srv://sample.mongodb.net/isolated" };
  const mapping = { ...sandboxSeller, status: "published", syncEnabled: true,
    productId: randomUUID(), auctionId: randomUUID(), stockSync: { revision: 1, pending: true } };
  const product = { _id: input.productId, type: "Game", source: "manual", status: "active", eneba: mapping };
  const remote = { id: mapping.auctionId, product: { id: mapping.productId }, declaredStock: 5, onHand: 50, status: "ACTIVE" };
  const state = { reads: 0, writes: [], owners: 1 };
  const job = mapping.stockSync;
  const matches = filter => sift(filter)(product);
  function patch(change) {
    for (const [k,v] of Object.entries(change.$set ?? {})) job[k.split(".").at(-1)] = v;
    for (const k of Object.keys(change.$unset ?? {})) delete job[k.split(".").at(-1)];
  }
  const store = {
    async findOneAndUpdate(filter, change) {
      if (!matches(filter)) return null;
      patch(change);
      return structuredClone(product);
    },
    countDocuments: async () => state.owners,
    findOne: async filter => matches(filter) ? product : null,
    async updateOne(filter, change) {
      if (!matches(filter)) return { matchedCount: 0 };
      patch(change);
      return { matchedCount: 1 };
    },
  };
  const db = { databaseName: "isolated", collection(name) {
    if (name === "products") return store;
    assert.equal(name, "productkeys");
    return { async countDocuments(filter) {
      assert.equal(filter.status, "available");
      assert.equal(filter.deliveredAt, null);
      assert.equal(filter.reservationItemId, null);
      return 2;
    } };
  } };
  const service = route("../src/lib/eneba/stockQueue.ts", env, {
    "server-only": {}, "./account": sellerAccount, "@/src/lib/mongodb": { getDb: () => db },
    "./stock": { verifyListing: load("../src/lib/eneba/stock.ts").verifyListing, sellerStock: async () => {
      state.reads++;
      if (state.stale) job.revision++;
      return { auctions: [structuredClone(remote)] };
    } },
    "./client": { enebaGraphQL: async (query, { input }) => {
      state.writes.push({ query, input });
      if (state.change) job.revision++;
      if (!state.offline) remote.declaredStock = input.statuses[0].declaredStock;
      if (state.offline || state.timeout) throw new Error("timeout");
      return { P_updateDeclaredStock: { success: true } };
    } },
  });
  return { ...service, product, remote, state, env, job, db };
}

test("fila comercial declara só as duas chaves locais, mesmo com 50 unidades convencionais", async () => {
  const f = stockFixture();
  const { env, seller } = productionFixture();
  Object.assign(f.env, env, { VERCEL: "1" });
  f.db.databaseName = seller.database;
  Object.assign(f.product.eneba, seller, { imported: true, commercialApproved: true, referenceCents: 1200,
    identity: JSON.stringify(["sample", "steam", "GAME", ["global"]]) });
  Object.assign(f.remote.product, { name: "Sample", isSellable: true, releasedAt: "2001-01-01",
    type: { value: "GAME" }, drm: { slug: "steam" }, regions: [{ code: "global" }] });
  Object.assign(f.remote, { price: { amount: 1200, currency: "EUR" }, countryPrices: [],
    blocked: false, hidden: false, wholesale: false });
  f.product.salePrice = 27.99;
  assert.equal((await f.processStockQueue(1)).confirmed, 1);
  assert.equal(f.state.writes.length, 1);
  assert.equal(JSON.stringify(f.state.writes[0].input), JSON.stringify({
    statuses: [{ auctionId: f.remote.id, declaredStock: 2 }],
  }));
  assert.equal(f.remote.onHand, 50);
  assert.equal(f.remote.price.amount, 1200);
  assert.equal(f.product.salePrice, 27.99);
  f.job.nextAt = new Date(0);
  f.remote.declaredStock = null;
  assert.equal((await f.processStockQueue(1)).failed, 1);
  assert.equal(f.state.writes.length, 1);
});

test("fila desativada por omissão e bloqueada em Production ou noutra conta", async () => {
  const f = stockFixture();
  delete f.env.ENEBA_STOCK_SYNC_ENABLED;
  await assert.rejects(f.processStockQueue());
  f.env.ENEBA_STOCK_SYNC_ENABLED = "true";
  f.env.VERCEL_ENV = "production";
  await assert.rejects(f.processStockQueue());
  f.env.VERCEL_ENV = "preview";
  f.env.ENEBA_AUTH_ID = "another";
  assert.equal((await f.processStockQueue()).scanned, 0);
  assert.equal(f.state.reads, 0);
});

test("dois processadores, atualização absoluta, resposta perdida e reconciliação sem duplicação", async () => {
  const f = stockFixture();
  f.state.timeout = true;
  const results = await Promise.all([f.processStockQueue(), f.processStockQueue()]);
  assert.equal(results.reduce((n,r) => n + r.confirmed, 0), 1);
  assert.equal(f.state.writes.length, 1);
  assert.match(f.state.writes[0].query, /P_updateDeclaredStock/);
  const input = f.state.writes[0].input.statuses;
  assert.equal(input.length, 1);
  assert.equal(input[0].declaredStock, 2);
  assert.equal(input[0].auctionId, f.remote.id);
  assert.equal(f.job.pending, false);
  f.job.nextAt = new Date(0);
  assert.equal((await f.processStockQueue()).confirmed, 1);
  assert.equal(f.state.writes.length, 1);
});

test("fila recupera concessão expirada, aplica espera crescente e comunica zero para inativo", async () => {
  const f = stockFixture();
  Object.assign(f.job, { lock: "abandoned", lockUntil: new Date(0) });
  f.product.status = "inactive";
  f.state.offline = true;
  assert.equal((await f.processStockQueue()).failed, 1);
  assert.ok(f.job.pending);
  assert.equal(f.job.failures, 1);
  assert.equal((await f.processStockQueue()).scanned, 0);
  assert.ok(f.retryDelay(1) > f.retryDelay(0));
  assert.equal(f.retryDelay(99), 3600000);
  f.state.offline = false;
  f.job.nextAt = new Date(0);
  assert.equal((await f.processStockQueue()).confirmed, 1);
  assert.equal(f.remote.declaredStock, 0);
  assert.equal(f.job.failures, 0);
});

test("nova versão antes ou durante a mutação fica pendente", async () => {
  for (const step of ["stale", "change"]) {
    const f = stockFixture();
    f.state[step] = true;
    assert.equal((await f.processStockQueue(1)).superseded, 1);
    assert.ok(f.job.pending);
    assert.equal(f.state.writes.length, step === "stale" ? 0 : 1);
  }
});

test("fila recusa ativar Declared Stock, anúncio ambíguo ou produto divergente", async () => {
  for (const step of ["conventional", "duplicate", "mismatch"]) {
    const f = stockFixture();
    if (step === "conventional") f.remote.declaredStock = null;
    if (step === "duplicate") f.state.owners++;
    if (step === "mismatch") f.remote.product.id = randomUUID();
    assert.equal((await f.processStockQueue()).failed, 1);
    assert.equal(f.state.writes.length, 0);
    assert.ok(f.job.pending);
  }
});

test("reserva Eneba recupera stock vencido na disputa sem libertar reservas de pagamento", async () => {
  paymentFixture();
  const { send } = callbackFixture();
  await send("RESERVE");
  expire();
  assert.ok((await send("RESERVE", randomUUID())).success);
  assert.equal(reservations[0].releaseReason, "expired");
  assert.equal(reservations[1].status, "reserved");
  assert.equal(queueChanges.length, 3);
});

test("rota Eneba recusa Bearer inválido, ambiente Production e pedidos sem linhas", async () => {
  const env = { ENEBA_ENV: "sandbox", ENEBA_AUTH_ID: "synthetic", ENEBA_CALLBACKS_ENABLED: "true", ENEBA_CALLBACK_TOKEN: randomUUID() };
  const { POST } = route("../app/api/eneba/declared-stock/route.ts", env, {
    "@/src/lib/eneba/account": sellerAccount, "next/server": { NextResponse: Response },
    "@/src/lib/eneba/callbacks": callbacks,
  });
  const send = token => POST(new Request("https://example.invalid/", {
    method: "POST", headers: { authorization: "Bearer " + token },
    body: JSON.stringify({ action: "RESERVE", orderId: randomUUID(), auctions: [] }),
  }));
  assert.equal((await send(randomUUID())).status, 401);
  assert.equal((await send(env.ENEBA_CALLBACK_TOKEN)).status, 400);
  env.VERCEL_ENV = "production";
  assert.equal((await send(env.ENEBA_CALLBACK_TOKEN)).status, 401);
  assert.equal(receipts.length, 0);
});

test("desativação de um anúncio publicado agenda stock na transação sem editar a associação", async () => {
  const env = { ENEBA_ENV: "sandbox", ENEBA_AUTH_ID: "synthetic" };
  const marks = [];
  const { PATCH } = route("../app/api/admin/products/[id]/route.ts", env, {
    "next/server": { NextResponse: Response },
    "@/src/lib/admin/acess": { getAdminAccess: () => ({ isAdmin: true }) },
    "@/src/lib/mongodb": { connectDB() {} },
    "@/src/models/product": { ProductModel: { updateOne(filter, change, options) {
      assert.equal(options.session, session);
      assert.equal(filter["eneba.status"], "published");
      assert.deepEqual(Object.keys(change.$set), ["status"]);
      assert.equal(change.$set.status, "inactive");
      return { matchedCount: 1 };
    } } },
    "@/src/models/productKey": { ProductKeyModel },
    "@/src/lib/inventory/reservations": inventory,
    "@/src/lib/inventory/stockChange": { markStockChanged(id, transaction) {
      assert.equal(transaction, session);
      marks.push(id);
    } },
    "@/src/lib/eneba/account": sellerAccount, "@/src/lib/eneba/commercialReview": {},
    "@/src/config/regions": {}, "@/src/schemas/adminProducts": {},
  });
  const res = await PATCH(new Request("https://example.invalid/api/admin/products/test", {
    method: "PATCH", headers: { origin: "https://example.invalid" },
    body: JSON.stringify({ deactivate: true, salePrice: 42 }),
  }), { params: { id: input.productId } });
  assert.equal(res.status, 200);
  assert.deepEqual(marks, [input.productId]);
});
