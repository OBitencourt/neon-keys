import test from "node:test";
import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { identity } from "./eneba-catalog-plan.mjs";
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import sift from "sift";

const makeLoader = (modules = {}) => createJiti(import.meta.url, {
  tsconfigPaths: true, tryNative: false, fsCache: false, moduleCache: false,
  virtualModules: { "server-only": {}, "@/src/lib/mongodb": {}, ...modules },
});
const load = makeLoader();
const { catalogPipeline, queryOptions, presentProduct } = load("../src/lib/admin/catalog.ts");
const { searchTitle, automaticMatch, fillMissing, screenshotFor, previewContent } = load("../src/lib/admin/steam.ts");
const game = { name: "Orbit™ Deluxe Steam Key GLOBAL", type: "Game", platform: "Steam", eneba: { imported: true, drm: "steam" } };
const candidates = [{ id: 8, name: "Orbit" }, { id: 9, name: "Orbit Deluxe" }];

test("Steam conserva a edição e só propõe a correspondência exata e única", () => {
  assert.equal(searchTitle(game), "orbit deluxe");
  assert.equal(searchTitle({ ...game, name: "Orbit Deluxe Steam Key (PC) LATAM" }), "orbit deluxe");
  assert.equal(automaticMatch(game, candidates, true), 9);
  assert.equal(automaticMatch(game, candidates.slice(0, 1), true), undefined);
  assert.equal(automaticMatch(game, [...candidates, { id: 10, name: "Orbit Deluxe" }], true), undefined);
  assert.equal(automaticMatch(game, candidates, false), undefined);
  for (const change of [{ type: "DLC" }, { platform: "Xbox" }, { eneba: { drm: "gog" } }]) {
    assert.equal(automaticMatch({ ...game, ...change }, candidates, true), undefined);
  }
});

test("Steam recusa imagens de outra aplicação ou origem e preserva conteúdo manual", () => {
  const valid = "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/9/test.jpg";
  assert.ok(screenshotFor(valid, 9));
  assert.ok(!screenshotFor(valid, 99));
  assert.ok(!screenshotFor(valid.replace("steamstatic.com", "steamstatic.com.invalid"), 9));
  assert.ok(!screenshotFor(valid.replace("https:", "http:"), 9));
  const images = { appId: 9, covers: [{ url: valid }], heroes: [], screenshots: Array(12).fill(valid) };
  const existing = { image: "cover", gallery: ["manual"], description: "Manual", steamAppId: 9 };
  assert.deepEqual(fillMissing(existing, images, "New"), {});
  assert.equal(fillMissing(game, images).gallery.length, 8);
  assert.equal(fillMissing(game, images, "<script>").description, undefined);
  assert.throws(() => fillMissing({ steamAppId: 8 }, images));
});

test("Steam partilha pesquisa e imagens entre variantes regionais e não aceita um ID arbitrário", async t => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push(url);
    if (init.method === "HEAD") {
      return new Response(null, { status: url.includes("_2x") ? 404 : 200, headers: { "Content-Type": "image/jpeg" } });
    }
    if (url.includes("storesearch")) return Response.json({ total: 2, items: candidates.map(c => ({ ...c, type: "app" })) });
    return Response.json({ 9: { success: true, data: { steam_appid: 9, name: "Orbit Deluxe",
      type: "game", short_description: "Synthetic description", screenshots: [] } } });
  });
  const a = await previewContent(game);
  const hits = requests.length;
  assert.equal(a.selected, 9);
  assert.ok(a.additions.image.endsWith("600x900.jpg"));
  assert.equal(a.additions.description, "Synthetic description");
  const b = await previewContent({ ...game, name: game.name.replace("GLOBAL", "BRAZIL") });
  assert.equal(a.selected, b.selected);
  assert.equal(requests.length, hits);
  assert.equal((await previewContent({ ...game, platform: "Xbox" })).selected, undefined);
  await assert.rejects(previewContent(game, 77));
});

test("Steam valida App ID e caminhos de imagens versionadas antes de usar a CDN", async t => {
  const hash = "a".repeat(40);
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (init.method === "HEAD") {
      assert(url.startsWith("https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/"));
      if (url.endsWith("/23/portrait.png")) return new Response(null, { headers: { "Content-Type": "image/png" } });
      return new Response(null, { status: url.includes(hash) ? 200 : 404, headers: { "Content-Type": "image/jpeg" } });
    }
    if (url.includes("GetItems") && decodeURIComponent(url).includes('"appid":23')) {
      return Response.json({ response: { store_items: [{ id: 23, assets: { library_capsule: "portrait.png" } }] } });
    }
    if (url.includes("GetItems")) return Response.json({ response: { store_items: [{ id: 21, assets: {
      library_capsule_2x: hash + "/library_capsule_2x.jpg", library_capsule: hash + "/library_600x900.jpg",
      library_hero: hash + "/../library_hero.jpg",
    } }] } });
    return Response.json({});
  });
  const { steamImages } = load("../src/lib/admin/steam.ts");
  const images = await steamImages(21);
  assert.equal(images.covers.length, 2);
  assert.equal(images.heroes.length, 0);
  assert.equal((await steamImages(22)).covers.length, 0);
  assert.equal((await steamImages(23)).covers.length, 1);
});

test("paginação por 25, contagem antes do limite e desempate por ID", () => {
  const pipeline = catalogPipeline({ page: "3", sort: "price" });
  const { rows, total } = pipeline.at(-1).$facet;
  assert.deepEqual(total, [{ $count: "n" }]);
  assert.deepEqual(rows.slice(0, 3), [{ $sort: { salePrice: 1, _id: 1 } }, { $skip: 50 }, { $limit: 25 }]);
  assert.equal(rows[3].$lookup.from, "productkeys");
  assert.equal(queryOptions({ page: "-1", sort: "__proto__" }).sort, "newest");
  assert.equal(queryOptions({ page: "bad" }).page, 1);
  assert.ok(catalogPipeline({ filter: "empty" }).some(stage => stage.$match?.available === 0));
});

test("enriquecimento não deixa o aviso de conteúdo em falta nem aprova o jogo", () => {
  const row = { hasDescription: true, image: "cover", salePrice: 4, counts: {},
    eneba: { imported: true, reviewReasons: ["edition", "missingContent", "verifyRegion"] } };
  const view = presentProduct(row);
  assert.deepEqual(view.reviewReasons, ["edition", "verifyRegion"]);
  assert.equal(view.commercialApproved, false);
  assert.ok(presentProduct({ ...row, image: "" }).reviewReasons.includes("missingContent"));
});

test("filtros usam texto literal, estado e plataforma e separam a origem externa", () => {
  const { match } = queryOptions({ q: "[Test].*", platform: "Steam", status: "inactive", filter: "missing" });
  const product = { name: "[Test].* Orbit", source: "manual", platform: "Steam", status: "inactive" };
  assert.ok(sift(match)(product));
  for (const change of [{ name: "Test" }, { platform: "Xbox" }, { status: "active" }]) {
    assert.ok(!sift(match)({ ...product, ...change }));
  }
  const row = presentProduct({ ...product, counts: {}, available: 0,
    eneba: { syncEnabled: true, accountRef: "private", environment: "production", onHand: 99 } });
  const artwork = queryOptions({ filter: "images" }).match;
  assert.ok(sift(artwork)(product));
  assert.ok(!sift(artwork)({ ...product, image: "cover", heroImage: "hero", gallery: ["shot"] }));
  assert.equal(row.stock, 0);
  assert.equal(row.canSync, false);
  assert.ok(!JSON.stringify(row).includes("private"));
});

function endpoint(admin) {
  const gameRecord = { ...game, updatedAt: new Date(0) };
  let reads = 0, writes = 0;
  const collection = {
    findOne() { reads++; return gameRecord; },
    updateOne(filter, change) {
      writes++;
      assert.equal(filter.updatedAt, gameRecord.updatedAt);
      assert.equal(change.$set.steamAppId, 9);
      assert.equal(change.$set.salePrice, undefined);
      return { matchedCount: 1 };
    },
  };
  const route = makeLoader({
    "@/src/lib/admin/acess": { getAdminAccess: () => ({ isAdmin: admin }) },
    "@/src/lib/mongodb": { getDb: () => ({ collection: () => collection }) },
    "@/src/lib/admin/steam": { previewContent: () => ({ selected: 9, additions: { steamAppId: 9 } }) },
  })("../app/api/admin/steam/enrich/route.ts");
  function request(extra, origin = "https://local.test") {
    return route.POST(new Request("https://local.test/api/admin/steam/enrich", {
      method: "POST", headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ id: "1".repeat(24), ...extra }),
    }));
  }
  return { request, gameRecord, counts: () => [reads, writes] };
}

test("sem administração, origem válida e confirmação de direitos não há escrita", async () => {
  const guest = endpoint(false);
  assert.equal((await guest.request({})).status, 403);
  assert.deepEqual(guest.counts(), [0, 0]);
  const api = endpoint(true);
  assert.equal((await api.request({}, "https://other.test")).status, 403);
  assert.equal((await api.request({ action: "apply" })).status, 403);
  assert.equal((await api.request({ image: "https://other.test" })).status, 400);
  assert.deepEqual(api.counts(), [0, 0]);
});

test("pré-visualização sem escrita, gravação condicional e recusa após edição concorrente", async () => {
  const api = endpoint(true);
  const { revision } = await (await api.request({})).json();
  assert.deepEqual(api.counts(), [1, 0]);
  const input = { revision, action: "apply", rightsConfirmed: true, candidate: 9 };
  assert.equal((await api.request(input)).status, 204);
  api.gameRecord.updatedAt = new Date(1);
  assert.equal((await api.request(input)).status, 409);
  assert.deepEqual(api.counts(), [3, 1]);
});

test("revisão comercial, falhas técnicas e fila são filtros independentes", () => {
  const game = { source: "manual", status: "inactive",
    eneba: { imported: true, commercialApproved: false, status: "unpublished" } };
  const filter = name => sift(queryOptions({ filter: name }).match)(game);
  assert.equal(filter("review"), true);
  assert.equal(filter("failed"), false);
  game.eneba.commercialApproved = true;
  game.eneba.status = "failed";
  game.eneba.stockSync = { pending: true };
  assert.equal(filter("review"), false);
  assert.ok(filter("failed"));
  assert.ok(filter("pendingStock"));
});

test("revisão regional exige autorização, confirmação individual e igualdade de origem", async () => {
  let isAdmin = false;
  const items = ["1", "2"].map(n => ({ id: n.repeat(24), confirmed: true, revision: new Date(1).toISOString() }));
  let region = "row";
  const changes = [];
  const collection = {
    findOne(filter) {
      assert.equal(filter["excludedCountries.0"].$exists, false);
      assert.equal(filter["eneba.commercialApproved"], false);
      return { eneba: { regionCodes: [String(filter._id) === items[0].id ? "latam" : region],
        accountRef: "demo", reviewReasons: ["edition", "verifyRegion", "activationCountries"] } };
    },
    updateOne(filter, change) { changes.push(change.$set); return { matchedCount: 1 }; },
  };
  const { POST } = makeLoader({
    "@/src/lib/admin/acess": { getAdminAccess: () => ({ isAdmin }) },
    "@/src/lib/mongodb": {
      getDb: () => ({ collection: () => collection }),
      client: { withSession: work => work({ withTransaction: async task => {
        try { await task(); } catch (error) { changes.length = 0; throw error; }
      } }) },
    },
  })("../app/api/admin/eneba/regions/route.ts");
  const send = (rows = items, countries = ["BR", "AR"]) => POST(new Request("https://test.invalid/api/admin/eneba/regions", {
    method: "POST", headers: { origin: "https://test.invalid", "content-type": "application/json" },
    body: JSON.stringify({ rows, countries }),
  }));
  assert.equal((await send()).status, 403);
  isAdmin = true;
  assert.equal((await send([items[0], { ...items[1], confirmed: false }])).status, 400);
  assert.equal((await send(items, ["XX"])).status, 400);
  assert.equal((await send()).status, 409);
  assert.equal(changes.length, 0);
  region = "latam";
  assert.equal((await send()).status, 204);
  assert.equal(changes.length, 2);
  assert.ok(changes.every(c => !c.status && !c["eneba.commercialApproved"] && !c["eneba.syncEnabled"]));
  assert.deepEqual(changes[0]["eneba.reviewReasons"], ["edition"]);
});

function importedGame(code = "latam") {
  const { accountRef } = load("../src/lib/eneba/account.ts");
  const { regionFor } = load("../src/utils/regionNormalizer.ts");
  const { storedAllowedCountries } = load("../src/config/regions.ts");
  const region = { includedCountries: [], excludedCountries: [], ...regionFor([code]) };
  const name = "Orbit " + code;
  return {
    _id: new Types.ObjectId(), updatedAt: new Date(1), source: "manual", type: "Game", status: "inactive",
    name, platform: "Steam", salePrice: 12.34, genre: "Other", description: "Local", image: "https://example.invalid/art",
    ...region, allowedCountries: storedAllowedCountries(region),
    eneba: { imported: true, commercialApproved: false, environment: "production",
      status: "unpublished", syncEnabled: false, commercialStatus: "ACTIVE",
      accountRef: accountRef("production", process.env.ENEBA_PROD_AUTH_ID || "example"),
      auctionId: randomUUID(), productId: randomUUID(), drm: "steam", regionCodes: [code],
      identity: identity({ name, drm: { slug: "steam" }, type: { value: "GAME" }, regions: [{ code }] }),
      reviewReasons: ["edition", "missingContent", "verifyAssociation"] },
  };
}

test("seleção global usa os filtros da tabela antes de paginar e exclui importações de teste e sincronizadas", () => {
  const filters = { page: "4", q: "Orbit", platform: "Steam", status: "inactive", filter: "empty" };
  const pipeline = catalogPipeline(filters, false, true);
  const { candidates, rows } = pipeline.at(-1).$facet;
  assert.ok(pipeline.slice(0, -1).some(stage => stage.$match?.available === 0));
  assert.equal(rows[1].$skip, 75);
  assert.ok(candidates.every(stage => !stage.$skip && !stage.$limit));
  const matches = sift({ $and: [pipeline[0].$match, candidates[0].$match] });
  const doc = importedGame();
  assert.ok(matches(doc));
  for (const change of [{ name: "Other" }, { platform: "Origin" }, { status: "active" },
    { eneba: { ...doc.eneba, environment: "sandbox" } }, { eneba: { ...doc.eneba, syncEnabled: true } }]) {
    assert.ok(!matches({ ...doc, ...change }));
  }
});

test("revisão em lote reconhece regiões e recusa dados comerciais inválidos ou sintéticos", () => {
  const { bulkIssue } = load("../src/lib/eneba/commercialReview.ts");
  for (const code of ["global", "latam", "Brazil", "PT"]) {
    assert.equal(bulkIssue(importedGame(code), "approve"), null);
  }
  const doc = importedGame();
  for (const fields of [{ image: "" }, { salePrice: 0 }, { salePrice: 1.234 }, { name: "Other edition" },
    { allowedCountries: [] }, { description: " " }, { platform: "Xbox" }, { type: "InventoryTest" }]) {
    assert.ok(bulkIssue({ ...doc, ...fields }, "approve"));
  }
  for (const patch of [{ environment: "sandbox" }, { productId: "demo" }, { auctionId: "" },
    { declarationIntent: "zero" }, { syncEnabled: true }, { status: "published" }, { identity: "" },
    { regionCodes: ["ROW"] }, { commercialStatus: "BLOCKED" }]) {
    const invalid = { ...doc, eneba: { ...doc.eneba, ...patch, commercialApproved: false } };
    assert.ok(bulkIssue(invalid, "approve"));
    assert.ok(bulkIssue(invalid, "activate"));
  }
  assert.ok(bulkIssue({ ...doc, eneba: { ...doc.eneba, commercialApproved: true, auctionId: "demo" } }, "activate"));
});

test("lote exige administrador, origem, IDs únicos, filtros e versões e altera só a decisão local", async () => {
  let isAdmin = false;
  const good = importedGame(), missing = importedGame(), old = importedGame(), other = importedGame();
  const duplicate = importedGame(), outside = importedGame();
  missing.description = "";
  other.platform = outside.platform = "Other";
  outside.eneba.auctionId = duplicate.eneba.auctionId;
  const docs = [good, missing, old, other, duplicate, outside];
  const rows = docs.slice(0, 5).map(doc => ({ id: String(doc._id), revision: doc.updatedAt.toISOString() }));
  old.updatedAt = new Date(2);
  const session = {};
  const writes = [];
  const ProductModel = {
    aggregate(stages) {
      return { session(current) {
        assert.equal(current, session);
        const found = docs.filter(sift({ $and: stages.filter(s => s.$match).map(s => s.$match) }));
        return stages.at(-1).$project ? found.map(d => d.eneba) : found;
      } };
    },
    updateMany(filter, change, options) {
      assert.equal(options.session, session);
      const matches = docs.filter(sift(filter));
      assert.deepEqual(matches, [good]);
      writes.push(change);
      return { matchedCount: matches.length };
    },
  };
  const { PATCH } = makeLoader({
    "@/src/lib/admin/acess": { getAdminAccess: () => ({ isAdmin }) },
    "@/src/lib/mongodb": { connectDB() {} },
    "@/src/models/product": { ProductModel },
    "@/src/lib/inventory/reservations": { inventoryTransaction: task => task(session) },
  })("../app/api/admin/products/bulk/route.ts");
  const filters = { q: "Orbit", platform: "Steam", sort: "price", filter: "", status: "" };
  const send = (data = {}, origin = "https://test.invalid") => PATCH(new Request("https://test.invalid/api/admin/products/bulk", {
    method: "PATCH", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ action: "approve", filters, rows, ...data }),
  }));
  assert.equal((await send()).status, 403);
  isAdmin = true;
  assert.equal((await send({}, "https://foreign.invalid")).status, 403);
  for (const data of [{ rows: [] }, { rows: [rows[0], rows[0]] }, { salePrice: 1 }, { action: "publish" }]) {
    assert.equal((await send(data)).status, 400);
  }
  assert.equal((await (await send({ action: "activate" })).json()).changed, 0);
  const result = await (await send()).json();
  assert.equal(result.changed, 1);
  assert.deepEqual(result.skipped.map(r => r.id), rows.slice(1).map(r => r.id));
  assert.match(result.skipped.map(r => r.reason).join(" "), /descrição.*Alterado.*filtros.*duplicada/);
  good.eneba.commercialApproved = true;
  assert.equal((await (await send()).json()).changed, 0);
  assert.equal((await (await send({ action: "activate" })).json()).changed, 1);
  good.status = "active";
  assert.equal((await (await send({ action: "deactivate" })).json()).changed, 1);
  assert.deepEqual(writes, [
    { $set: { "eneba.commercialApproved": true, "eneba.reviewReasons": [] } },
    { $set: { status: "active" } }, { $set: { status: "inactive" } },
  ]);
  ProductModel.updateMany = () => ({ matchedCount: 0 });
  assert.equal((await send({ action: "deactivate" })).status, 409);
});
