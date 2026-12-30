import { testTarget } from "./testDatabase.mjs";
import assert from "node:assert/strict";
import type { Db } from "mongodb";
import { Types, type ClientSession } from "mongoose";
import type { Listing, Scope, Destination } from "@/src/lib/eneba/catalogImport";
import { createJiti } from "jiti";
import { createRequire } from "node:module";
import { readSellerCatalog } from "./diagnose-eneba-production.mjs";

export const load = createJiti(import.meta.url, { tsconfigPaths: true, tryNative: false,
  nativeModules: ["mongoose", "mongodb"],
  virtualModules: { "server-only": createRequire(import.meta.url)("server-only") },
});
const catalog: typeof import("@/src/lib/eneba/catalogImport") = load("../src/lib/eneba/catalogImport");
const { demoScope }: typeof import("@/src/lib/eneba/catalogDemo") = load("../src/lib/eneba/catalogDemo");
const { previewContent }: typeof import("@/src/lib/admin/steam") = load("../src/lib/admin/steam");

export async function pilotCatalog(db: Db) {
  assert.equal(db.databaseName, testTarget().database);
  const { rows, scope } = await readSellerCatalog({}) as { rows: Listing[]; scope: Scope };
  const existing = await db.collection("products").find({}, {
    projection: { name: 1, platform: 1, salePrice: 1, eneba: 1, steamAppId: 1 },
  }).toArray();
  const plan = catalog.buildPlan(rows, existing as unknown as Destination[], scope);
  const listings: Listing[] = [];
  const artwork = new Map<string, { steamAppId: number; image: string; heroImage: string; gallery: string[] }>();
  const used = new Set(existing.map(p => p.steamAppId));
  const expected = new Map([
    ["Choo-Choo Charles (PC) Steam Key GLOBAL", 1766740],
    ["Sniper Elite 5 (PC) Steam Key GLOBAL", 1029690],
    ["Patron Steam Key GLOBAL", 1538570],
  ]);
  for (const candidate of plan) {
    if (candidate.action !== "createDraft" || candidate.platform !== "Steam" ||
        candidate.region?.regionPreset !== "GLOBAL" || candidate.reasons.length) continue;
    if (!expected.has(candidate.name)) continue;
    const game = catalog.draftFor(candidate);
    const match = await previewContent(game).catch(() => null);
    if (!match?.automatic || !match.selected || expected.get(candidate.name) !== match.selected ||
        used.has(match.selected)) continue;
    const { image, heroImage, gallery } = match.additions;
    if (!image || !heroImage || !gallery?.length) continue;
    used.add(match.selected);
    // Apenas título, DRM e região. Nunca persistir IDs, preços ou stock do vendedor.
    const slug = "pilot-54-" + match.selected;
    const id = "demo-" + slug;
    listings.push({
      ...demoScope, id,
      product: { id: "item-" + slug, name: "[TEST] " + game.name, slug, isSellable: true,
        drm: { slug: "steam" }, regions: [{ code: "global" }], type: { value: "GAME" } },
      price: { currency: "EUR", amount: 100 }, status: "ACTIVE", enabled: true,
      blocked: false, hidden: false, onHand: 0, onHold: 0, unitsSold: 0, declaredStock: null,
    });
    artwork.set(id, { steamAppId: match.selected, image, heroImage, gallery });
    console.log("Steam", game.name, match.selected, "capa, hero e capturas", gallery.length);
    if (listings.length === 3) break;
  }
  assert.equal(listings.length, 3);
  const planned = catalog.buildPlan(listings, existing as unknown as Destination[], demoScope);
  assert(planned.every(p => p.action === "createDraft"));
  return { listings, artwork, scope: demoScope };
}

export async function persistPilot(db: Db, pilot: Awaited<ReturnType<typeof pilotCatalog>>,
  ids: Types.ObjectId[], session: ClientSession) {
  const { ProductModel }: typeof import("@/src/models/product") = load("../src/models/product");
  const { listings, artwork, scope } = pilot;
  assert.equal(ids.length, 3);
  const selection = listings.map(p => p.id);
  const result = await catalog.importCatalog(listings, scope, {
    async list() {
      const docs = await db.collection("products").find({}, { session,
        projection: { name: 1, platform: 1, eneba: 1, salePrice: 1, steamAppId: 1 },
      }).toArray();
      const apps = new Set([...artwork.values()].map(item => item.steamAppId));
      assert(!docs.some(doc => apps.has(doc.steamAppId)));
      return docs as unknown as Destination[];
    },
    async create(draft) {
      const id = draft.eneba.auctionId;
      const data = artwork.get(id);
      assert(data && id.startsWith("demo-pilot-54-") && draft.status === "inactive" && !draft.eneba.syncEnabled);
      await ProductModel.create([{ ...draft, ...data, _id: ids[selection.indexOf(id)] }], { session });
    },
    async update() { throw new Error("Insert only"); },
  }, selection, false);
  assert.equal(result.completed, 3);
  assert.equal(result.failed.length, 0);
}

export async function verifyPilot(db: Db, pilot: Awaited<ReturnType<typeof pilotCatalog>>, ids: Types.ObjectId[]) {
  const { listings, artwork, scope } = pilot;
  const selection = listings.map(p => p.id);
  const saved = await db.collection("products").find({ "eneba.auctionId": { $in: selection } }).toArray();
  assert.equal(saved.length, 3);
  for (const [i, id] of selection.entries()) {
    const doc = saved.find(p => p._id.equals(ids[i]));
    assert(doc && doc.status === "inactive" && doc.eneba.auctionId === id && doc.eneba.imported &&
      doc.eneba.syncEnabled === false && doc.eneba.commercialApproved === false &&
      doc.eneba.status === "unpublished" && doc.salePrice === 0);
    const { image, heroImage, steamAppId, gallery } = doc;
    assert.deepEqual({ image, heroImage, steamAppId, gallery }, artwork.get(id));
  }
  assert.equal(await db.collection("productkeys").countDocuments({ productId: { $in: ids } }), 0);
  // Repetição sobre dados relidos após o commit. Nunca escrever na segunda passagem.
  const reject = async () => { throw new Error("Unexpected duplicate"); };
  const replay = await catalog.importCatalog(listings, scope, {
    async list() { return saved as unknown as Destination[]; }, create: reject, update: reject,
  }, selection, false);
  assert.equal(replay.completed, 0);
  assert.equal(replay.failed.length, 0);
  assert(replay.plan.every(row => row.action === "unchanged"));
}
