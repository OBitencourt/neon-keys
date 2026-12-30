import test from "node:test";
import assert from "node:assert/strict";
import { checkConfig, classifyDenial, inspectDeclaredStatus, inspectPilot, inspectSeller, queries } from "./diagnose-eneba-production.mjs";
import { planCatalog } from "./eneba-catalog-plan.mjs";

function listing() {
  return {
    id: "auction-private", product: {
      id: "catalog-private", name: "Synthetic game", slug: "example",
      drm: { slug: "steam" }, regions: [{ code: "EU" }], type: { value: "Game" },
    },
    onHand: 4, onHold: 1, unitsSold: 3, declaredStock: null, enabled: true, status: "ACTIVE",
    price: { amount: 1500, currency: "EUR" },
  };
}

test("piloto lê só anúncios e tipos de callback, recusa retenções e confirma por ID", async () => {
  const sample = listing();
  const item = { ...sample, enabled: false, status: "INACTIVE", blocked: false, hidden: false,
    wholesale: false, onHand: 0, onHold: 0, countryPrices: [{ country: "PT", price: sample.price }],
    product: { ...sample.product, isSellable: true, releasedAt: "2001-01-01" } };
  const run = (rows, latest = item) => inspectPilot(async (operation, args) => {
    if (operation === "callbacks") return { P_apiCallbacks: [] };
    assert.equal(operation, "stock");
    if (args.stockId) assert.equal(args.stockId, item.id);
    return { S_stock: { edges: (args.stockId ? [latest] : rows).map(node => ({ node })),
      pageInfo: { hasNextPage: false } } };
  });
  assert.equal((await run([item])).candidate.id, item.id);
  for (const change of [{ onHold: 1 }, { enabled: true }, { declaredStock: 0 }, { onHand: 1 }]) {
    assert.equal((await run([{ ...item, ...change }])).candidate, null);
  }
  assert.equal((await run([item, { ...item, id: "another" }])).candidate, null);
  await assert.rejects(run([item], { ...item, enabled: true }), /Unstable listing/);
});

test("configuração recusa ambiente comercial na app, mistura de credenciais e endpoints divergentes", () => {
  const checks = checkConfig({
    ENEBA_ENV: "production", ENEBA_PROD_CLIENT_ID: "synthetic",
    ENEBA_PROD_AUTH_URL: "https://user.eneba.com.invalid/oauth/token",
    ENEBA_PROD_GRAPHQL_URL: "https://api.eneba.com/graphql/",
    ENEBA_PROD_AUTH_ID: "same", ENEBA_AUTH_ID: "same", ENEBA_PROD_AUTH_SECRET: "synthetic",
  });
  assert.equal(checks.sandbox, false);
  assert.equal(checks.distinct, false);
  assert.equal(checks.client, false);
  assert.equal(checks.graphqlEndpoint, false);
  assert.equal(checks.authEndpoint, false);
});

test("operações fechadas de leitura sem segredos, valores de chaves ou encomendas", () => {
  for (const query of Object.values(queries)) {
    assert.match(query, /^query\b/);
    assert.doesNotMatch(query, /mutation|subscription|authorization|orderNumber|callbackResponse|filename/i);
  }
  const reads = Object.values(queries).filter((q) => q.includes("S_keys("));
  assert.ok(reads.length > 0);
  for (const q of reads) {
    assert.match(q, /state: ACTIVE/);
    assert.match(q, /node \{ id state format deletable \}/);
    assert.doesNotMatch(q, /value/i);
  }
  assert.equal(Object.isFrozen(queries), true);
});

test("falha na consulta mínima impede todas as leituras seguintes", async () => {
  const calls = [];
  await assert.rejects(inspectSeller(async (op) => { calls.push(op); return null; }, {}));
  assert.deepEqual(calls, ["probe"]);
});

test("estado da conta não é inferido de anúncios ou callbacks e respeita a paginação", async () => {
  const calls = [];
  const result = await inspectDeclaredStatus(async (op, args) => {
    calls.push(op);
    if (op === "root") return { __schema: { queryType: { fields: [{ name: "S_stock" }] } } };
    if (op === "callbacks") return { P_apiCallbacks: [] };
    return { S_stock: {
      pageInfo: { hasNextPage: !args.after, endCursor: "next" },
      edges: (args.after ? [4] : [null, 0]).map(declaredStock => ({
        node: { id: "private-" + declaredStock, declaredStock },
      })),
    } };
  });
  assert.deepEqual(calls, ["root", "declarations", "declarations", "callbacks"]);
  assert.deepEqual(result, {
    operations: ["S_stock"], auctions: 3, conventional: 1, zero: 1, positive: 1,
    callbacks: { valid: true, count: 0, types: {} }, accountActivation: "unconfirmed",
  });
});

test("declaração ausente ou inválida não equivale a null", async () => {
  for (const declaredStock of [undefined, -1, "0"]) {
    await assert.rejects(inspectDeclaredStatus(async () => ({
      S_stock: { pageInfo: { hasNextPage: false }, edges: [{ node: { id: "x", declaredStock } }] },
    })), /GraphQL/);
  }
});

test("paginação, inventário misto, amostra restrita e relatório sem identificadores", async () => {
  const a = listing();
  const b = { ...a, id: "other-private", declaredStock: 6, onHand: 2 };
  const report = {};
  await inspectSeller(async (op, args) => {
    switch (op) {
      case "probe": return { __typename: "Query" };
      case "schema": return { product: { fields: [{ name: "isSellable" }] } };
      case "stock": return { S_stock: {
        edges: [{ node: args.after ? a : b }],
        pageInfo: { hasNextPage: !args.after, endCursor: "next" },
      } };
      case "catalog": return { S_products: { edges: [] } };
      case "product": return { S_product: { id: args.id, isSellable: false } };
      case "callbacks": return { P_apiCallbacks: [] };
      case "active2":
        assert.equal(args.id0, b.id);
        assert.equal(args.id1, a.id);
        return {
          k0: { pageInfo: { hasNextPage: false }, edges: [] },
          k1: { pageInfo: { hasNextPage: false }, edges: [{ node: {
            id: "key-private", state: "ACTIVE", format: "TEXT", deletable: true,
          } }] },
        };
      default: assert.fail(op);
    }
  }, report);
  assert.equal(report.complete, true);
  assert.equal(report.stock.auctions, 2);
  assert.equal(report.stock.products, 1);
  assert.equal(report.stock.onHand, 6);
  assert.equal(report.stock.onHold, 2);
  assert.equal(report.stock.declaredStock, 6);
  assert.equal(planCatalog([a, b]).filter((p) => p.action === "duplicate").length, 2);
  assert.deepEqual(report.callbacks, { valid: true, count: 0, types: {} });
  assert.equal(report.isSellableRead, true);
  assert.equal(report.keys.removableText, 1);
  assert.doesNotMatch(JSON.stringify(report), /private|Synthetic game/);
});

test("paginação repetida não gera totais válidos", async () => {
  const report = {};
  await assert.rejects(inspectSeller(async (op) => {
    if (op === "probe") return { __typename: "Query" };
    if (op === "schema") return null;
    return { S_stock: { edges: [{ node: listing() }], pageInfo: { hasNextPage: true, endCursor: "x" } } };
  }, report), /Pagination/);
  assert.equal(report.stock, undefined);
});

test("simulação idempotente preserva preço local e bloqueia associações entre ambientes", () => {
  const a = listing();
  const [draft] = planCatalog([a]);
  assert.equal(draft.action, "createDraft");
  assert.ok(draft.manual.includes("salePrice"));
  assert.equal(draft.reference.salePrice, undefined);
  assert.equal(draft.candidate.status, "inactive");
  assert.equal(draft.observed.amount, 1500);
  assert.equal(draft.observed.onHand, 4);
  assert.throws(() => planCatalog([{ ...a, environment: "sandbox" }]));
  const links = [draft.reference];
  a.price.amount++;
  assert.equal(planCatalog([a], links)[0].action, "unchanged");
  a.product.slug = "updated";
  assert.equal(planCatalog([a], links)[0].action, "updateMetadata");
  a.product.name += " Deluxe";
  assert.equal(planCatalog([a], links)[0].action, "review");
  assert.throws(() => planCatalog([a], [{ ...draft.reference, environment: "sandbox" }]));
});

test("DLC, dados incompletos e candidatos duplicados não geram jogos novos", () => {
  const a = listing();
  a.product.type.value = "DLC";
  assert.equal(planCatalog([a])[0].action, "incompatible");
  a.product.type.value = "Game";
  a.product.regions = [];
  assert.equal(planCatalog([a])[0].action, "review");
  assert.ok(planCatalog([a, a]).every((p) => p.action === "duplicate"));
});

test("erros de autenticação só expõem categorias fixas", () => {
  assert.deepEqual(classifyDenial("text/html", "cloudflare: private"), { format: "html", hint: "gateway" });
  assert.deepEqual(classifyDenial("application/json", "IP not allowed: private"), { format: "json", hint: "ip-policy" });
  assert.deepEqual(classifyDenial(null, "unclassified private"), { format: "other", hint: "unknown" });
});
