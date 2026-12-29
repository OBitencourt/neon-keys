import test from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { createJiti } from "jiti";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { activeKeys, callbackSummary } from "./eneba-active-keys.mjs";

const load = createJiti(import.meta.url, {
  tsconfigPaths: true, tryNative: false, jsx: { runtime: "automatic" }, fsCache: false,
  virtualModules: {
    "server-only": {},
    "@/src/models/productKey": { ProductKeyModel: { aggregate: async () => [] } },
  },
});
const { buildPlan, importCatalog, draftFor, regionFor, platformFor } = load("../src/lib/eneba/catalogImport.ts");
const { demoListings: rows, demoScope: scope } = load("../src/lib/eneba/catalogDemo.ts");
const { ProductModel } = load("../src/models/product.ts");
const { availableQuantities } = load("../src/lib/inventory/availability.ts");

function memory() {
  const documents = [];
  return {
    documents,
    list: async () => documents,
    create: async (draft) => documents.push(draft),
    update: async (doc, fields) => Object.assign(doc.eneba, fields),
  };
}

test("dry-run por omissão e repetição idempotente sobre o destino", async () => {
  const store = memory();
  const ids = rows.slice(0, 3).map((a) => a.id);
  const preview = await importCatalog(rows, scope, store, ids);
  assert.equal(preview.completed, 0);
  assert.equal(store.documents.length, 0);
  assert.equal((await importCatalog(rows, scope, store, ids, false)).completed, 3);
  assert.equal((await importCatalog(rows, scope, store, ids, false)).completed, 0);
  assert.equal(store.documents.length, 3);
  assert.equal(new Set(store.documents.map((d) => d.slug)).size, 3);
});

test("variantes regionais do mesmo jogo mantêm associações distintas entre execuções", async () => {
  const store = memory();
  const [global, other] = structuredClone(rows);
  other.product.name = global.product.name;
  const third = structuredClone(other);
  third.id = "another-auction";
  third.product.id = "another-product";
  third.product.regions = [{ code: "argentina" }];
  const variants = [global, other, third];
  const ids = variants.map(p => p.id);
  assert.equal((await importCatalog(variants, scope, store, ids, false)).completed, 3);
  assert.equal((await importCatalog(variants, scope, store, ids, false)).completed, 0);
  assert.equal(store.documents.length, 3);
});

test("stock e preço remotos não ativam o produto nem criam chaves", async () => {
  const row = buildPlan(rows, [], scope)[0];
  const draft = new ProductModel(draftFor(row));
  await draft.validate();
  assert.ok(row.observed.onHand > 0);
  assert.equal(draft.status, "inactive");
  assert.equal(draft.salePrice, 0);
  assert.equal(draft.eneba.referenceCents, 1299);
  assert.equal(draft.eneba.syncEnabled, false);
  assert.equal(draft.eneba.status, "unpublished");
  assert.equal(draft.eneba.onHand, undefined);
  assert.equal(draft.keys, undefined);
  assert.equal((await availableQuantities([draft._id])).size, 0);
});

test("preços, exclusões, descrições e imagens personalizados sobrevivem a uma atualização", async () => {
  const store = memory();
  const ids = [rows[0].id];
  await importCatalog(rows, scope, store, ids, false);
  const [doc] = store.documents;
  Object.assign(doc, { salePrice: 42, image: "cover", heroImage: "hero", description: "local", gallery: ["art"] });
  doc.excludedCountries = ["BR"];
  const changed = structuredClone(rows);
  changed[0].price.amount += 100;
  const result = await importCatalog(changed, scope, store, ids, false);
  assert.equal(result.completed, 1);
  assert.equal(doc.eneba.referenceCents, 1399);
  assert.deepEqual(doc.excludedCountries, ["BR"]);
  assert.deepEqual([doc.salePrice, doc.image, doc.heroImage, doc.description, doc.gallery], [42, "cover", "hero", "local", ["art"]]);
});

test("IDs repetidos, colisões por título e edições distintas", () => {
  const [a, b] = rows;
  assert.ok(buildPlan([a, a], [], scope).every((p) => p.action === "duplicate"));
  assert.equal(buildPlan([a], [{ name: a.product.name, platform: "Steam" }], scope)[0].action, "review");
  const sameTitle = { ...b, product: { ...b.product, name: a.product.name, regions: a.product.regions } };
  assert.ok(buildPlan([a, sameTitle], [], scope).every((p) => p.action === "duplicate"));
  assert.ok(buildPlan([a, b], [], scope).every((p) => p.action === "createDraft"));
  const doc = draftFor(buildPlan([a], [], scope)[0]);
  const renamed = { ...a, product: { ...a.product, name: b.product.name } };
  assert.equal(buildPlan([renamed], [doc], scope)[0].action, "review");
});

test("contas, ambientes e documentos antigos nunca são vinculados implicitamente", () => {
  const doc = draftFor(buildPlan(rows, [], scope)[0]);
  for (const change of [{ environment: "production" }, { accountRef: "another" }]) {
    assert.throws(() => buildPlan(rows, [], { ...scope, ...change }));
    const foreign = { ...doc, eneba: { ...doc.eneba, ...change } };
    const plan = buildPlan(rows, [foreign], scope);
    assert.equal(plan[0].linked, false);
    assert.equal(plan[0].action, "review");
  }
  const old = new ProductModel({ eneba: { auctionId: rows[0].id } });
  assert.equal(old.eneba.environment, undefined);
  assert.equal(buildPlan(rows, [old], scope)[0].action, "review");
});

test("bloqueados, inativos, não vendáveis e tipos incompatíveis ficam fora do lote", async () => {
  const disabled = structuredClone(rows[0]);
  disabled.product.isSellable = false;
  assert.equal(buildPlan([disabled], [], scope)[0].action, "review");
  const plan = buildPlan(rows, [], scope);
  assert.equal(plan.filter((p) => p.action === "createDraft").length, 6);
  assert.ok(plan.filter((p) => p.commercialStatus !== "ACTIVE").every((p) => p.action === "review"));
  assert.ok(plan.filter((p) => p.type !== "GAME").every((p) => p.action === "incompatible"));
  const store = memory();
  await assert.rejects(importCatalog(rows, scope, store, [rows[0].id, rows.at(-1).id], false));
  assert.equal(store.documents.length, 0);
});

test("países ISO, regiões ambíguas e DRM", () => {
  for (const code of ["Europe", "ROW", "unknown"]) assert.equal(regionFor([code]), null);
  assert.deepEqual(regionFor(["LATAM"]), { regionPreset: "LATAM" });
  assert.deepEqual(regionFor(["Germany"]), regionFor(["DE"]));
  assert.deepEqual(regionFor(["mexico"]).includedCountries, ["MX"]);
  assert.equal(regionFor(["GLOBAL", "Europe"]), null);
  assert.equal(regionFor(["GLOBAL"]).regionPreset, "GLOBAL");
  for (const [region, iso] of Object.entries({ brazil: "BR", turkey: "TR", poland: "PL", united_kingdom: "GB", united_states: "US", argentina: "AR" })) {
    assert.deepEqual(regionFor([region]).includedCountries, [iso]);
  }
  assert.equal(platformFor("windows_store"), "Windows Store");
  assert.equal(platformFor("uplay"), "Ubisoft Connect");
  assert.notEqual(platformFor("xbox"), platformFor("windows_store"));
  assert.equal(platformFor("unknown"), null);
});

test("falha parcial permite repetir apenas o que falta", async () => {
  const store = memory();
  const ids = rows.slice(0, 3).map((a) => a.id);
  const create = store.create;
  store.create = async (doc) => {
    if (doc.eneba.auctionId === ids[1]) throw new Error();
    await create(doc);
  };
  const partial = await importCatalog(rows, scope, store, ids, false);
  assert.deepEqual(partial.failed, [ids[1]]);
  assert.equal(partial.completed, 2);
  store.create = create;
  assert.equal((await importCatalog(rows, scope, store, ids, false)).completed, 1);
  assert.equal(store.documents.length, 3);
});

test("callbacks vazios distinguem-se de resposta ausente ou inválida", () => {
  assert.deepEqual(callbackSummary({ P_apiCallbacks: [] }), { valid: true, count: 0, types: {} });
  for (const data of [null, {}, { P_apiCallbacks: {} }, { P_apiCallbacks: [{}] }]) {
    assert.equal(callbackSummary(data).valid, false);
    assert.equal(callbackSummary(data).count, null);
  }
});

test("amostra ACTIVE paginada exclui retenções e formatos incompatíveis do piloto", async () => {
  const listings = rows.slice(0, 2).map((row, i) => ({ ...row, onHand: 2, onHold: i }));
  const key = (id, format = "TEXT", deletable = true) => ({ node: { id, format, deletable, state: "ACTIVE" } });
  const page = (edges, next = false) => ({ edges, pageInfo: { hasNextPage: next, endCursor: "c" } });
  const result = await activeKeys(async (op, args) => {
    if (op === "active2") return { k0: page([key("a")], true), k1: page([key("b"), key("c", "IMAGE", false)]) };
    assert.equal(args.after0, "c");
    return { k0: page([key("d")]) };
  }, listings);
  assert.equal(result.pilotCandidates, 2);
  assert.equal(result.removableText, 3);
  assert.equal(result.otherFormats, 1);
  assert.equal(result.nonRemovable, 1);
  assert.equal(result.complete, true);
});

function adminRoute(isAdmin) {
  const route = createJiti(import.meta.url, {
    tsconfigPaths: true, tryNative: false, moduleCache: false, fsCache: false,
    virtualModules: {
      "@/src/lib/admin/acess": { getAdminAccess: async () => ({ isAdmin }) },
      "@/src/lib/eneba/catalogStore": {
        demoAvailable: () => true, demoWritesAllowed: () => false, demoStore: async () => memory(),
      },
    },
  })("../app/api/admin/eneba/import/route.ts");
  return (payload, origin = "https://example.invalid") => route.POST(new Request("https://example.invalid/api/admin/eneba/import", {
    method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(payload),
  }));
}

test("painel e rota recusam acesso indevido, importação comercial e escrita não autorizada", async () => {
  assert.equal((await adminRoute(false)({})).status, 403);
  const send = adminRoute(true);
  assert.equal((await send({}, "https://foreign.invalid")).status, 403);
  assert.equal((await send({ environment: "production" })).status, 400);
  assert.equal((await send({ action: "confirm" })).status, 403);
});

test("seleção e simulação revalidam a pré-visualização sem expor a conta", async () => {
  const send = adminRoute(true);
  const preview = await (await send({})).json();
  assert.equal(preview.canPersist, false);
  assert.ok(!JSON.stringify(preview).includes(scope.accountRef));
  const selection = { action: "simulate", ids: [rows[0].id], revision: preview.revision };
  assert.equal((await send({ ...selection, revision: "x".repeat(64) })).status, 409);
  assert.equal((await send({ ...selection, ids: ["demo-pass"] })).status, 400);
  const result = await (await send(selection)).json();
  assert.equal(result.persisted, false);
  assert.equal(result.completed, 1);
  assert.equal(result.rows[0].linked, true);
  assert.equal(result.rows[0].action, "unchanged");
  assert.equal((await (await send({})).json()).rows[0].linked, false);
});

test("painel inicia em dry-run sem botões de escrita", () => {
  const component = load("../src/components/admin/catalogImport.tsx").default;
  const html = renderToStaticMarkup(createElement(component));
  assert.match(html, /Pré-visualizar catálogo/);
  assert.match(html, /Simulação/);
  assert.doesNotMatch(html, /Guardar rascunhos de teste/);
});

test("piloto com jogo elegível e rascunho LATAM não ativa nem sincroniza e admite reenvio", async () => {
  const store = memory();
  const ids = ["demo-orbit", "demo-relay", "demo-drift"];
  const plan = buildPlan(rows, [], scope);
  assert.equal(plan.filter(p => p.canImport).length, 9);
  assert.equal(plan.filter(p => p.reviewDraft).length, 3);
  const review = plan.find(p => p.auctionId === "demo-relay");
  assert.equal(review.reviewDraft, false);
  assert.equal((await importCatalog(rows, scope, store, ids, false)).completed, 3);
  assert.equal((await importCatalog(rows, scope, store, ids, false)).completed, 0);
  const draft = store.documents.find(p => p.eneba.auctionId === "demo-relay");
  assert.equal(draft.status, "inactive");
  assert.equal(draft.eneba.commercialApproved, false);
  assert.equal(draft.eneba.syncEnabled, false);
  assert.equal(draft.regionPreset, "LATAM");
  assert.equal(draft.allowedCountries.length, 20);
  assert.ok(!draft.eneba.reviewReasons.includes("verifyRegion"));
  assert.ok(draft.eneba.reviewReasons.includes("edition"));
  await new ProductModel(draft).validate();
});

test("lote em revisão recusa bloqueios comerciais, tipo errado e conflitos de identidade", async () => {
  const store = memory();
  await assert.rejects(importCatalog(rows, scope, store, ["demo-circuit"], false));
  const game = rows.find(row => row.id === "demo-relay");
  for (const change of [{ isSellable: false }, { type: { value: "DLC" } }, { drm: null }]) {
    const item = { ...game, product: { ...game.product, ...change } };
    assert.equal(buildPlan([item], [], scope)[0].canImport, false);
  }
  assert.equal(buildPlan([game], [{ name: game.product.name, platform: "Windows Store" }], scope)[0].canImport, false);
  assert.equal(buildPlan([game, game], [], scope)[0].canImport, false);
  assert.equal(store.documents.length, 0);
});

test("aliases de país e revisão territorial explícita preservam exclusões específicas", () => {
  const { commercialIssues, unchangedIdentity } = load("../src/lib/eneba/commercialReview.ts");
  assert.equal(regionFor(["Worldwide"]).regionPreset, "GLOBAL");
  assert.deepEqual(regionFor(["BR"]), regionFor(["Brazil"]));
  assert.deepEqual(regionFor(["Latin America"]), regionFor(["latam"]));
  const mapping = draftFor(buildPlan(rows, [], scope).find(p => p.auctionId === "demo-relay")).eneba;
  const game = { name: "Synthetic", regionPreset: "LATAM", excludedCountries: ["AR"],
    platform: "Windows Store", image: "cover", description: "local", salePrice: 1 };
  assert.deepEqual(commercialIssues(mapping, game), []);
  assert.ok(commercialIssues(mapping, { ...game, includedCountries: ["US"] }).includes("verifyRegion"));
  assert.deepEqual(commercialIssues(mapping, { ...game, regionPreset: "CUSTOM", includedCountries: ["BR"], excludedCountries: [] }), []);
  assert.ok(commercialIssues(mapping, { ...game, regionPreset: "GLOBAL" }).includes("verifyRegion"));
  assert.ok(commercialIssues(mapping, { ...game, platform: "Steam" }).includes("verifyDrm"));
  assert.ok(!unchangedIdentity(game, { ...game, excludedCountries: [] }));
});

test("pré-visualização inclui rascunhos regionais mas exclui bloqueados na confirmação", async () => {
  const send = adminRoute(true);
  const preview = await (await send({})).json();
  assert.ok(preview.rows.find(p => p.id === "demo-relay").canImport);
  assert.equal(preview.rows.find(p => p.id === "demo-circuit").canImport, false);
  const input = { action: "simulate", revision: preview.revision, ids: ["demo-relay", "demo-orbit"] };
  assert.equal((await send({ ...input, ids: ["demo-circuit"] })).status, 400);
  const response = await (await send(input)).json();
  assert.equal(response.completed, 2);
  assert.equal(response.persisted, false);
});

test("editor só pede confirmação pendente e permite visibilidade sem chaves após aprovação", () => {
  const Form = createJiti(import.meta.url, {
    tsconfigPaths: true, tryNative: false, jsx: { runtime: "automatic" }, fsCache: false,
    virtualModules: { "next/navigation": { useRouter: () => ({}) } },
  })("../src/components/admin/editProductForm.tsx").default;
  const product = { id: "1", status: "inactive", name: "Example", platform: "Steam", salePrice: 1,
    regionPreset: "LATAM", includedCountries: [], excludedCountries: [], gallery: [],
    genre: "Other", description: "", image: "" };
  const render = commercialApproved => renderToStaticMarkup(createElement(Form, { product,
    inventory: { ...product, region: "LATAM", imported: true, stock: 0, commercialStatus: "ACTIVE",
      canActivate: true, commercialApproved, originalRegions: ["latam"], reviewReasons: [] } }));
  const approved = render(true);
  assert.match(approved, /Revisão comercial · Aprovada/);
  assert.doesNotMatch(approved, /Verifiquei a associação/);
  assert.match(approved, /<option value="active">Ativo/);
  assert.match(render(false), /Verifiquei a associação/);
});

test("editor bloqueia testes e aceita importação comercial aprovada sem stock nem nova confirmação", async () => {
  const draft = draftFor(buildPlan(rows, [], scope).find(p => p.auctionId === "demo-relay"));
  const id = "a".repeat(24);
  const local = { ...draft, _id: id, regionPreset: "CUSTOM", includedCountries: ["BR"], excludedCountries: [] };
  const editor = createJiti(import.meta.url, {
    tsconfigPaths: true, tryNative: false, moduleCache: false, fsCache: false, virtualModules: {
      "server-only": {}, "@/src/lib/admin/acess": { getAdminAccess: () => ({ isAdmin: true }) },
      "@/src/lib/mongodb": { connectDB() {} },
      "@/src/lib/inventory/reservations": { inventoryTransaction: task => task({}) },
      "@/src/lib/inventory/stockChange": { markStockChanged: () => assert.fail() },
      "@/src/models/productKey": { ProductKeyModel: { countDocuments: () => assert.fail() } },
      "@/src/models/product": { ProductModel: {
        findOne: () => local,
        updateOne(filter, change) {
          if (local.eneba.environment === "sandbox") assert.equal(change.$set.status, "inactive");
          local.status = change.$set.status;
          local.eneba.commercialApproved = change.$set["eneba.commercialApproved"];
          return { matchedCount: 1 };
        },
      } },
    },
  })("../app/api/admin/products/[id]/route.ts");
  function save(changes) {
    return editor.PATCH(new Request("https://test.invalid/api/admin/products/" + id, {
      method: "PATCH", headers: { origin: "https://test.invalid", "content-type": "application/json" },
      body: JSON.stringify({ ...local, description: "Test", genre: "Other", salePrice: 1,
        originalPrice: null, image: "https://example.invalid/test", gallery: [], heroImage: "",
        steamAppId: null, ...changes }),
    }), { params: { id } });
  }
  assert.equal((await save({ status: "active", approveCommercial: true })).status, 409);
  const incomplete = await save({ approveCommercial: true, description: " ", image: "" });
  assert.equal(incomplete.status, 409);
  assert.match((await incomplete.json()).error, /descrição.*capa/);
  assert.equal((await save({ approveCommercial: false, description: "", salePrice: 0,
    includedCountries: [], image: "" })).status, 200);
  assert.equal(local.eneba.commercialApproved, false);
  assert.equal((await save({ regionPreset: "GLOBAL", approveCommercial: true })).status, 409);
  assert.equal((await save({ approveCommercial: true })).status, 200);
  assert.equal(local.eneba.commercialApproved, true);
  assert.equal((await save({ status: "active" })).status, 409);

  const { accountRef } = load("../src/lib/eneba/account.ts");
  local.name = "Example";
  local.eneba = { ...local.eneba, environment: "production", commercialApproved: false,
    accountRef: accountRef("production", process.env.ENEBA_PROD_AUTH_ID || "example"),
    productId: randomUUID(), auctionId: randomUUID() };
  assert.equal((await save({ status: "active" })).status, 409);
  assert.equal((await save({ status: "active", approveCommercial: true })).status, 200);
  assert.equal((await save({ description: "Nova descrição" })).status, 200);
  assert.equal(local.eneba.commercialApproved, true);
  assert.equal((await save({ name: "Different edition" })).status, 409);
  assert.equal((await save({ includedCountries: ["BR", "AR"] })).status, 409);
  assert.equal((await save({ status: "inactive" })).status, 200);
  assert.equal((await save({ status: "active" })).status, 200);
  assert.equal(local.eneba.syncEnabled, false);
});

test("preço inicial vem do vendedor em cêntimos EUR, sem margem nem substituição de preços locais", async () => {
  const seller = { environment: "production", accountRef: "seller" };
  const item = { ...structuredClone(rows[0]), ...seller, price: { currency: "EUR", amount: 1399 },
    lowestPrice: { amount: 15 }, onHand: 99 };
  const store = memory();
  const run = () => importCatalog([item], seller, store, [item.id], false);
  assert.equal((await run()).completed, 1);
  const [game] = store.documents;
  assert.equal(game.salePrice, 13.99);
  assert.equal(game.status, "inactive");
  assert.equal(game.eneba.syncEnabled, false);
  assert.equal(game.eneba.referenceCents, 1399);
  assert.equal(game.eneba.onHand, undefined);
  game.salePrice = 7.25;
  item.price.amount = 1567;
  assert.equal((await run()).completed, 1);
  assert.equal(game.eneba.referenceCents, 1567);
  assert.equal(game.salePrice, 7.25);
  assert.equal(store.documents.length, 1);
  for (const price of [{ amount: 112, currency: "USD" }, { amount: 1.5, currency: "EUR" },
    { amount: 0, currency: "EUR" }, { amount: 100000000, currency: "EUR" }]) {
    assert.equal(buildPlan([{ ...item, price }], [], seller)[0].canImport, false);
  }
});
