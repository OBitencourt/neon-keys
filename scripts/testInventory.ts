import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { createJiti } from "jiti";
import mongoose from "mongoose";
import { testTarget } from "./testDatabase.mjs";

// Aguardar TODAS as operações antes de validar ou iniciar a limpeza.
async function both<T>(a: Promise<T>, b: Promise<T>) {
  const results = await Promise.allSettled([a, b]);
  return results.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
}

async function main() {
  if (process.argv[2] !== "--approved-staging-write") {
    throw new Error("Explicit approval required");
  }
  const { database } = testTarget();
  mongoose.set("autoIndex", false);
  mongoose.set("autoCreate", false);
  const load = createJiti(import.meta.url, {
    tsconfigPaths: true,
    tryNative: false,
    nativeModules: ["mongoose", "mongodb"],
    virtualModules: { "server-only": createRequire(import.meta.url)("server-only") },
  });
  const { connectDB, db, client }: typeof import("@/src/lib/mongodb") =
    load("@/src/lib/mongodb");
  assert(client && db);
  const { ProductModel }: typeof import("@/src/models/product") =
    load("@/src/models/product");
  const { ProductKeyModel }: typeof import("@/src/models/productKey") =
    load("@/src/models/productKey");
  const { InventoryReservationModel: Reservations }: typeof import("@/src/models/inventoryReservation") =
    load("@/src/models/inventoryReservation");
  const { encryptKey, getKeyFingerprint }: typeof import("@/src/lib/inventory/encryption") =
    load("@/src/lib/inventory/encryption");
  const {
    reserveKeys, deliverKeys, releaseKeys, recoverExpiredReservations, ReservationExpiredError,
  }: typeof import("@/src/lib/inventory/reservations") = load("@/src/lib/inventory/reservations");

  const run = "inventory-test-" + randomUUID();
  const productId = new mongoose.Types.ObjectId();
  const keyIds = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  const refs = new Set<string>();
  const productFilter = { _id: productId, slug: run, type: "InventoryTest" };
  const keyFilter = { productId, _id: { $in: keyIds } };
  const scope = { productId: productId.toString() };
  const request = (name: string, quantity = 1, source: "neonkeys" | "eneba" = "neonkeys") => {
    const referenceId = run + ":" + name;
    refs.add(referenceId);
    return { ...scope, referenceId, source, quantity, expiresAt: new Date(Date.now() + 300_000) };
  };
  const duplicate = request("duplicate");
  const expired = request("expired", 2);
  const late = request("late");
  const excess = request("excess", 3);
  const orders = [request("direct", 2), request("market", 2, "eneba")];
  const finalOrder = request("final", 2);
  const runFilter = { productId, referenceId: { $in: [...refs] } };
  const available = () => ProductKeyModel.countDocuments({ ...keyFilter, status: "available" });

  async function expire(order: typeof expired) {
    // Mudar o prazo apenas da reserva acabada de criar neste ensaio.
    const result = await reserveKeys(order);
    const changed = await Reservations.updateOne(
      { _id: result.reservationId, productId, referenceId: order.referenceId, status: "reserved" },
      { $set: { expiresAt: new Date(0) } },
    );
    assert.equal(changed.modifiedCount, 1);
  }

  let created = false;
  try {
    assert.equal(db.databaseName, database);
    await connectDB();
    assert.equal(mongoose.connection.name, db.databaseName);
    // Não construir índices nem executar o teste se faltar a unicidade.
    const indexes = await Reservations.collection.indexes();
    assert(indexes.some((index) => index.unique && !index.partialFilterExpression &&
      Object.keys(index.key).length === 2 && index.key.source && index.key.referenceId));
    const keyIndexes = await ProductKeyModel.collection.indexes();
    assert(keyIndexes.some((index) => index.unique && index.key.reservationItemId));
    assert.equal(await Reservations.countDocuments({ referenceId: { $in: [...refs] } }), 0);
    assert.equal(await ProductKeyModel.countDocuments({ productId }), 0);

    const syntheticKeys = keyIds.map((_id) => {
      const value = "synthetic-only:" + randomUUID();
      return { _id, productId, encryptedKey: encryptKey(value), fingerprint: getKeyFingerprint(value) };
    });
    console.log("Synthetic inventory run", run);
    await mongoose.connection.transaction(async (session) => {
      await ProductModel.create([{
        ...productFilter,
        name: "[TEST] " + run,
        status: "active",
        source: "manual",
        platform: "Synthetic",
        region: "GLOBAL",
        salePrice: 1,
        eneba: { syncEnabled: false },
      }], { session });
      await ProductKeyModel.insertMany(syntheticKeys, { session });
    });
    created = true;

    await assert.rejects(reserveKeys(excess), /Out of stock/);
    assert.equal(await available(), 2);
    console.log("Insufficient stock rollback passed.");

    const [a, b] = await both(reserveKeys(duplicate), reserveKeys(duplicate));
    assert.deepEqual(a, b);
    assert.equal(await available(), 1);
    await both(releaseKeys(duplicate), releaseKeys(duplicate));
    assert.equal((await reserveKeys(duplicate)).status, "released");
    assert.equal(await available(), 2);
    console.log("Concurrent duplicate reservations and cancellations passed.");

    await expire(expired);
    const recovered = await both(recoverExpiredReservations(scope), recoverExpiredReservations(scope));
    assert.equal(recovered[0].released + recovered[1].released, 1);
    assert.equal(recovered[0].failed + recovered[1].failed, 0);
    assert.equal((await reserveKeys(expired)).releaseReason, "expired");
    assert.equal(await available(), 2);

    await expire(late);
    await assert.rejects(deliverKeys(late), ReservationExpiredError);
    assert.equal(await available(), 2);
    console.log("Concurrent recovery and late delivery rejection passed.");

    const race = await Promise.allSettled(orders.map(reserveKeys));
    const winner = race.findIndex((entry) => entry.status === "fulfilled");
    assert(winner >= 0);
    const loser = race[1 - winner];
    assert(loser.status === "rejected" && loser.reason.message === "Out of stock");
    assert.equal(await available(), 0);
    console.log("Cross-channel competition passed.");

    const order = orders[winner];
    const [delivery, cancel] = await Promise.allSettled([deliverKeys(order), releaseKeys(order)]);
    assert.notEqual(delivery.status, cancel.status);
    if (delivery.status === "rejected") {
      assert.match(delivery.reason.message, /already released/);
      assert.equal(await available(), 2);
      await reserveKeys(finalOrder);
    } else {
      assert(cancel.status === "rejected" && /cannot be released/.test(cancel.reason.message));
    }
    const paid = delivery.status === "fulfilled" ? order : finalOrder;
    const [first, repeated] = await both(deliverKeys(paid), deliverKeys(paid));
    assert.deepEqual(first.keys, repeated.keys);
    assert.equal(new Set(first.keys).size, 2);
    await assert.rejects(deliverKeys(late), ReservationExpiredError);
    assert.equal(await available(), 0);
    assert.equal(await ProductKeyModel.countDocuments({ ...keyFilter, status: "delivered" }), 2);
    console.log("Concurrent delivery, cancellation and repeated delivery passed.");
  } finally {
    try {
      if (created) {
        await mongoose.connection.transaction(async (session) => {
          assert(await ProductModel.exists(productFilter).session(session));
          const own = await Reservations.find(runFilter).select("_id").session(session);
          await Reservations.deleteMany({
            ...runFilter, _id: { $in: own.map((row) => row._id) },
          }, { session });
          const removed = await ProductKeyModel.deleteMany(keyFilter, { session });
          assert.equal(removed.deletedCount, keyIds.length);
          const product = await ProductModel.deleteOne(productFilter, { session });
          assert.equal(product.deletedCount, 1);
        });
        assert.equal(await Reservations.countDocuments(runFilter), 0);
        assert.equal(await ProductKeyModel.countDocuments(keyFilter), 0);
        assert.equal(await ProductModel.countDocuments(productFilter), 0);
        console.log("Synthetic run cleanup verified.");
      }
    } finally {
      await client.close();
    }
  }
}

main().then(() => console.log("Inventory staging checks passed.")).catch(() => {
  // Nunca imprimir erros de asserção que possam incluir chaves ou credenciais.
  console.error("Inventory staging checks blocked or failed. Check approval, configuration and run cleanup.");
  process.exitCode = 1;
});
