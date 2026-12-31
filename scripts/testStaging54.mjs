// Execução local única. --preview só lê. Cada execução com escrita requer autorização.
import assert from "node:assert/strict";
import { mkdirSync, appendFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { testTarget } from "./testDatabase.mjs";
import { localMongoUri } from "../src/lib/databaseScope.ts";
import { load, pilotCatalog, persistPilot, verifyPilot } from "./stagingCatalog.ts";

mongoose.set("autoIndex", false);
mongoose.set("autoCreate", false);
const objectId = () => new mongoose.Types.ObjectId();
const run = "pilot-54-" + randomUUID();
const journal = new URL("../.neon-keys-pilots/" + run + ".jsonl", import.meta.url);
const record = data => appendFileSync(journal, JSON.stringify(data) + "\n", { mode: 0o600, flush: true });
const productId = objectId();
const product = { _id: productId, slug: run, type: "InventoryTest" };
const accountRef = "inventory-test-" + productId;
const order = objectId();
const checkout = { productId, reservationId: objectId(), quantity: 1, reservationReference: order + ":" + productId };
const auction = { productId, quantity: 1, auctionId: run, amount: 100 };
const request = (name, quantity, source) => ({ productId: String(productId), source, quantity,
  referenceId: run + ":" + name, expiresAt: new Date(Date.now() + 900_000) });
const hold = request("hold", 4, "eneba");
const delivery = request("delivery", 1, "neonkeys");
const references = [hold.referenceId, delivery.referenceId, checkout.reservationReference, run + ":" + run];
let step = "configuração";

async function checkIndexes(db) {
  for (const [collection, fields] of [
    ["products", ["slug"]], ["productkeys", ["fingerprint"]], ["productkeys", ["reservationItemId"]],
    ["inventoryreservations", ["source", "referenceId"]],
  ]) {
    const indexes = await db.collection(collection).indexes();
    assert(indexes.some(i => i.unique && !i.sparse && Object.keys(i.key).join() === fields.join() &&
      (fields[0] === "reservationItemId" ? i.partialFilterExpression?.reservationItemId?.$type === "string"
        : !i.partialFilterExpression)));
  }
}

async function unusedExamples(keys) {
  const { getKeyFingerprint, encryptKey, decryptKey } = load("../src/lib/inventory/encryption");
  const patterns = Array.from({ length: 9 }, (_, i) => String(i + 1).repeat(4));
  patterns.push("1010", "1212", "1313", "1414", "1515");
  const values = patterns.map(pattern => Array(4).fill(pattern).join("-"));
  const fingerprints = values.map(getKeyFingerprint);
  const taken = new Set(await keys.distinct("fingerprint", { fingerprint: { $in: fingerprints } }));
  const available = values.filter((_, i) => !taken.has(fingerprints[i])).slice(0, 5);
  assert.equal(available.length, 5);
  assert.equal(new Set(available.map(getKeyFingerprint)).size, 5);
  assert(available.every(v => decryptKey(encryptKey(v)) === v));
  console.log("Exemplos livres e substituições", available.filter(v => values.indexOf(v) < 5).length,
    available.filter(v => values.indexOf(v) >= 5).length);
  return available;
}

// Forçar duas leituras da mesma última unidade antes de permitir qualquer escrita.
async function race(db, services, examples) {
  const { inventoryTransaction, reserveCheckoutLine, reserveEnebaLine, OutOfStockError,
    settleEneba, finishCheckout, readCheckoutKeys, readEnebaKeys } = services;
  const ready = Promise.withResolvers();
  const timer = setTimeout(() => ready.resolve(), 12_000);
  const attempts = [0, 0];
  let conflicts = 0;
  const compete = index => inventoryTransaction(async session => {
    attempts[index]++;
    if (attempts[index] === 1) {
      const count = await db.collection("productkeys").countDocuments({ productId, status: "available" }, { session });
      assert.equal(count, 1);
      if (attempts.every(n => n > 0) && firstReady) ready.resolve();
      firstReady = true;
      await ready.promise;
    }
    try {
      return index === 0 ? await reserveCheckoutLine(session, order, checkout, hold.expiresAt)
        : await reserveEnebaLine(session, run, auction, hold.expiresAt);
    } catch (error) {
      if (error.code === 112 && error.hasErrorLabel?.("TransientTransactionError")) conflicts++;
      throw error;
    }
  });
  let firstReady = false;
  const results = await Promise.allSettled([compete(0), compete(1)]);
  clearTimeout(timer);
  const winner = results.findIndex(r => r.status === "fulfilled");
  console.log("Disputa", { winner: ["neonkeys", "eneba"][winner], attempts, conflicts });
  assert(winner >= 0 && results[1 - winner].reason instanceof OutOfStockError);
  assert(conflicts > 0 && attempts[1 - winner] > 1);
  const rows = await db.collection("inventoryreservations").find({ productId }).toArray();
  assert.equal(rows.length, 2);
  assert.equal(rows.filter(row => row.referenceId === references[2 + winner]).length, 1);
  const read = winner === 0 ? () => readCheckoutKeys(order, checkout) : () => readEnebaKeys(run, auction);
  if (winner === 0) {
    await inventoryTransaction(s => finishCheckout(s, order, [checkout], "delivered"));
    await assert.rejects(inventoryTransaction(s => finishCheckout(s, order, [checkout], "cancelled")),
      /Checkout reservation mismatch/);
  } else {
    for (const action of ["PROVIDE", "PROVIDE", "CANCEL"]) {
      assert.equal(await inventoryTransaction(s => settleEneba(s, run, [auction], action)), "delivered");
    }
  }
  const first = await read();
  assert(first.length === 1 && examples.includes(first[0]));
  assert.deepEqual(await read(), first);
}

async function concurrent(work) {
  const results = await Promise.allSettled([work(), work()]);
  return results.map(r => {
    if (r.status === "rejected") throw r.reason;
    return r.value;
  });
}

async function exercise(db, services, examples) {
  const { inventoryTransaction, reserveCheckoutLine, reserveKeys, deliverKeys, releaseKeys, OutOfStockError } = services;
  const { processInventoryTestQueue } = load("../src/lib/eneba/stockQueue");
  const products = db.collection("products");
  const keys = db.collection("productkeys");
  const job = async () => (await products.findOne(product)).eneba.stockSync;
  step = "rollback";
  const initial = await job();
  assert(initial.pending && initial.revision === 1);
  await assert.rejects(inventoryTransaction(async session => {
    await reserveCheckoutLine(session, order, checkout, hold.expiresAt);
    await services.reserveEnebaLine(session, run, { ...auction, quantity: 5 }, hold.expiresAt);
  }), OutOfStockError);
  assert.deepEqual(await job(), initial);
  assert.equal(await keys.countDocuments({ productId, status: "available" }), 5);
  assert.equal(await db.collection("inventoryreservations").countDocuments({ productId }), 0);
  console.log("Rollback integral confirmado.");

  step = "reservas e disputa";
  const [a, b] = await concurrent(() => reserveKeys(hold));
  assert.deepEqual(a, b);
  assert.equal(a.keyIds.length, 4);
  assert.equal((await job()).revision, 2);
  await race(db, services, examples);
  assert.equal(await keys.countDocuments({ productId, status: "available" }), 0);
  assert.equal((await job()).revision, 4);
  step = "cancelamento e entrega";
  await concurrent(() => releaseKeys(hold));
  assert.equal((await reserveKeys(hold)).status, "released");
  await reserveKeys(delivery);
  const [first, repeated] = await concurrent(() => deliverKeys(delivery));
  assert.deepEqual(first, repeated);
  assert(first.keys.length === 1 && examples.includes(first.keys[0]));
  await assert.rejects(releaseKeys(delivery), /cannot be released/);
  assert.equal(await keys.countDocuments({ productId, status: "delivered" }), 2);
  assert.equal(await keys.countDocuments({ productId, status: "available" }), 3);
  assert.equal((await job()).revision, 7);
  console.log("Reservas, cancelamentos e entregas idempotentes confirmados.");

  step = "recuperação da fila";
  let remote = 0;
  const sent = [];
  const worker = () => processInventoryTestQueue(productId, {
    async read() { return remote; },
    async write(id, quantity) {
      assert.equal(id, run);
      sent.push(quantity);
      if (sent.length > 1) remote = quantity;
      throw new Error("Simulated timeout");
    },
  });
  assert.equal((await worker()).failed, 1);
  const pending = await job();
  assert(pending.pending && pending.failures === 1 && !pending.lock);
  assert.equal((await worker()).scanned, 0);
  // Simular um processo interrompido, sem esperar pela concessão de três minutos.
  const stale = await products.updateOne({ ...product, "eneba.stockSync.revision": 7,
    "eneba.stockSync.pending": true, "eneba.accountRef": accountRef }, { $set: {
    "eneba.stockSync.lock": run, "eneba.stockSync.lockUntil": new Date(0), "eneba.stockSync.nextAt": new Date(0),
  } });
  assert.equal(stale.modifiedCount, 1);
  const [x, y] = await concurrent(worker);
  assert.equal(x.scanned + y.scanned, 1);
  assert.equal(x.confirmed + y.confirmed, 1);
  assert.deepEqual(sent, [3, 3]);
  const done = await job();
  assert(!done.pending && !done.lock && done.failures === 0 && done.checkedAt);
  console.log("Fila recuperada, confirmação única e quantidade 3 no destino simulado.");
}

async function cleanup(db, transaction, keyIds) {
  const keys = db.collection("productkeys");
  const reservations = db.collection("inventoryreservations");
  const products = db.collection("products");
  const ownKeys = { productId, _id: { $in: keyIds } };
  const ownProduct = { ...product, "eneba.accountRef": accountRef, "eneba.auctionId": run };
  const ownRefs = { productId, referenceId: { $in: references } };
  const reservationIds = await reservations.distinct("_id", ownRefs);
  record({ keyIds, reservationIds });
  await transaction(async session => {
    assert.equal(await reservations.countDocuments({ productId }, { session }), reservationIds.length);
    assert.equal(await keys.countDocuments({ productId }, { session }), keyIds.length);
    const deleted = await reservations.deleteMany({ ...ownRefs, _id: { $in: reservationIds } }, { session });
    assert.equal(deleted.deletedCount, reservationIds.length);
    assert.equal((await keys.deleteMany(ownKeys, { session })).deletedCount, 5);
    assert.equal((await products.deleteOne(ownProduct, { session })).deletedCount, 1);
  });
  assert.equal(await reservations.countDocuments({ productId }), 0);
  assert.equal(await keys.countDocuments({ productId }), 0);
  assert.equal(await products.countDocuments({ _id: productId }), 0);
  record({ inventoryRemoved: true });
  console.log("Limpeza verificada", { products: 1, keys: keyIds.length, reservations: reservationIds.length });
}

async function main() {
  const mode = process.argv[2];
  assert(process.argv.length === 3 && ["--preview", "--approved-staging-write", "--local"].includes(mode));
  const local = mode === "--local";
  assert.equal(process.env.MONGODB_URI === localMongoUri, local);
  assert(!process.env.VERCEL && !process.env.VERCEL_ENV && !process.env.CI);
  assert(process.env.ENEBA_ENV === "sandbox" && process.env.ENEBA_STOCK_SYNC_ENABLED !== "true" &&
    process.env.ENEBA_ALLOW_SANDBOX_CREATION !== "true");
  const { database } = testTarget();
  const { connectDB, client, db } = load("../src/lib/mongodb");
  const services = load("../src/lib/inventory/reservations");
  const { insertProductKeys } = load("../src/lib/inventory/addKey");
  const { ProductModel } = load("../src/models/product");
  const { getKeyFingerprint } = load("../src/lib/inventory/encryption");
  const drafts = [objectId(), objectId(), objectId()];
  try {
    step = "pré-verificação";
    await connectDB();
    assert.equal(db.databaseName, database);
    assert.equal(mongoose.connection.getClient(), client);
    assert.equal(mongoose.get("autoIndex"), false);
    await checkIndexes(db);
    const keys = db.collection("productkeys");
    const examples = await unusedExamples(keys);
    const fingerprints = examples.map(getKeyFingerprint);
    assert.equal(await db.collection("inventoryreservations").countDocuments({
      $or: [{ productId }, { referenceId: { $in: references } }],
    }), 0);
    assert.equal(await keys.countDocuments({ productId }), 0);
    assert.equal(await db.collection("products").countDocuments({ _id: { $in: [productId, ...drafts] } }), 0);
    step = "catálogo e imagens";
    // O ensaio Docker nunca consulta o catálogo externo nem importa rascunhos.
    const pilot = local ? null : await pilotCatalog(db);
    if (mode === "--preview") return;
    mkdirSync(new URL(".", journal), { recursive: true });
    record({ run, drafts, productId, references });
    console.log("Ensaio", run);
    step = "inserção transacional";
    const keyIds = await services.inventoryTransaction(async session => {
      assert.equal(await keys.countDocuments({ fingerprint: { $in: fingerprints } }, { session }), 0);
      if (pilot) await persistPilot(db, pilot, drafts, session);
      await ProductModel.create([{
        ...product, name: "[TEST] " + run, platform: "Synthetic", source: "manual",
        salePrice: 1, region: "GLOBAL", status: "active",
        eneba: { environment: "sandbox", accountRef, productId: run, auctionId: run,
          syncEnabled: true, status: "published" },
      }], { session });
      await insertProductKeys(String(productId), examples, session);
      const rows = await keys.find({ productId, fingerprint: { $in: fingerprints } },
        { session, projection: { _id: 1 } }).toArray();
      assert.equal(rows.length, 5);
      return rows.map(k => k._id);
    });
    try {
      record({ draftsCommitted: !local, keyIds });
      if (pilot) {
        step = "persistência e repetição";
        await verifyPilot(db, pilot, drafts);
        console.log("Três rascunhos inativos sem stock. Repetição sem alterações.");
      }
      await exercise(db, services, examples);
    } finally {
      await cleanup(db, services.inventoryTransaction, keyIds);
    }
    if (local) return;
    step = "verificação final";
    await verifyPilot(db, pilot, drafts);
    record({ verified: true });
    console.log("Três rascunhos preservados e verificados.");
  } finally {
    await client.close();
  }
}

main().catch(error => {
  // Não imprimir detalhes de documentos, credenciais, valores comparados ou respostas externas.
  const line = error.stack?.match(/(?:testStaging54.mjs|stagingCatalog.ts):\d+/)?.[0];
  console.error("Ensaio interrompido", step, line, Number.isInteger(error.code) ? error.code : "");
  process.exitCode = 1;
});
