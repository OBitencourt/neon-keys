import { activeKeys, activeQueries, callbackSummary } from "./eneba-active-keys.mjs";
import { createJiti } from "jiti";
import { MongoClient } from "mongodb";
import { getStagingUri } from "./testDatabase.mjs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";

// Separador Production do guia oficial. O hash identifica o client_id público,
// sem copiar identificadores da configuração local para o repositório.
const AUTH_URL = "https://user.eneba.com/oauth/token";
const API_URL = "https://api.eneba.com/";
const CLIENT_HASH = "0a46b003b11ef18ab3985aac7a2d66e9b7aab44b87bc836ed1cfbe9ac0342f3a";

export function checkConfig(env) {
  return {
    sandbox: env.ENEBA_ENV === "sandbox",
    authEndpoint: env.ENEBA_PROD_AUTH_URL === AUTH_URL,
    graphqlEndpoint: [API_URL, API_URL.slice(0, -1)].includes(env.ENEBA_PROD_GRAPHQL_URL),
    client: createHash("sha256").update(env.ENEBA_PROD_CLIENT_ID ?? "").digest("hex") === CLIENT_HASH,
    credentials: Boolean(env.ENEBA_PROD_AUTH_ID?.trim() && env.ENEBA_PROD_AUTH_SECRET?.trim()),
    distinct: env.ENEBA_PROD_AUTH_ID !== env.ENEBA_AUTH_ID &&
      env.ENEBA_PROD_AUTH_SECRET !== env.ENEBA_AUTH_SECRET,
  };
}

function localConfig() {
  if (process.env.VERCEL || process.env.VERCEL_ENV || process.env.CI) throw new Error();
  const env = parseEnv(readFileSync(new URL("../.env", import.meta.url), "utf8"));
  const checks = checkConfig(env);
  console.log("Configuração local", checks);
  if (!Object.values(checks).every(Boolean)) throw new Error();
  return env;
}

// Só documentos definidos aqui. IDs e cursores são variáveis, nunca texto GraphQL.
const productFields = "id name slug isSellable drm { slug } regions { code } type { value }";
export const queries = Object.freeze({
  probe: "query { __typename }",
  root: "query PublicOperations { __schema { queryType { fields { name } } } }",
  declarations: `query Declarations($after: String) {
    S_stock(first: 25, after: $after) {
      pageInfo { hasNextPage endCursor }
      edges { node { id declaredStock } }
    }
  }`,
  schema: `query SellerSchema {
    __schema { queryType { fields { name } } }
    product: __type(name: "S_API_Product") { fields { name } }
    region: __type(name: "S_ProductRegion") { fields { name } }
    key: __type(name: "S_API_Key") { fields { name } }
    states: __type(name: "S_KeyState") { enumValues { name } }
  }`,
  stock: `query Stock($after: String) {
    S_stock(first: 25, after: $after) {
      pageInfo { hasNextPage endCursor }
      edges { node {
        id product { ${productFields} } price { amount currency }
        unitsSold onHand onHold declaredStock status enabled hidden blocked
      } }
    }
  }`,
  catalog: "query Catalog { S_products(first: 1) { edges { node { id } } } }",
  product: "query Product($id: S_Uuid!) { S_product(productId: $id) { id isSellable } }",
  productId: "query Product($id: S_Uuid!) { S_product(productId: $id) { id } }",
  callbacks: "query Callbacks { P_apiCallbacks { type } }",
  ...activeQueries,
});

// Classificação restrita. Nunca devolver cabeçalhos, respostas ou mensagens do fornecedor.
export function classifyDenial(contentType, text) {
  const format = contentType?.includes("json") ? "json" : contentType?.includes("html") ? "html" : "other";
  let hint = "unknown";
  if (/\bip (?:address )?(?:is )?(?:not (?:allowed|whitelisted)|blocked)|(?:whitelist|allowlist)/i.test(text)) {
    hint = "ip-policy";
  } else if (/(?:expired|invalid)[ _-]*(?:access[ _-]*)?token|token (?:has |is )?expired/i.test(text)) {
    hint = "token";
  } else if (/insufficient[ _-]scope|missing permission/i.test(text)) {
    hint = "permissions";
  } else if (/cloudflare|request blocked|access denied by proxy/i.test(text)) {
    hint = "gateway";
  }
  return { format, hint };
}

async function post(url, headers, body, report) {
  const response = await fetch(url, {
    method: "POST", redirect: "error", cache: "no-store",
    signal: AbortSignal.timeout(15000), headers, body,
  });
  const stage = url === AUTH_URL ? "oauthHttp" : "graphqlHttp";
  report[stage] = response.status;
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      report.denial = classifyDenial(response.headers.get("content-type"), await response.text());
    }
    throw new Error("HTTP " + response.status);
  }
  return response.json();
}

async function authenticate(env, report) {
  if (!Object.values(checkConfig(env)).every(Boolean)) throw new Error();
  const token = await post(AUTH_URL, { "Content-Type": "application/x-www-form-urlencoded" },
    new URLSearchParams({
      grant_type: "api_consumer", client_id: env.ENEBA_PROD_CLIENT_ID,
      id: env.ENEBA_PROD_AUTH_ID, secret: env.ENEBA_PROD_AUTH_SECRET,
    }), report);
  if (token.token_type?.toLowerCase() !== "bearer" || !token.access_token?.trim() ||
      !Number.isFinite(token.expires_in) || token.expires_in <= 0) throw new Error();
  const expires = Date.now() + token.expires_in * 1000;

  return async (operation, variables = {}) => {
    if (!Object.hasOwn(queries, operation) || Date.now() >= expires) throw new Error();
    const result = await post(API_URL, {
      Authorization: "Bearer " + token.access_token, "Content-Type": "application/json",
    }, JSON.stringify({ query: queries[operation], variables }), report);
    if (result.errors?.length || !result.data) {
      if (operation === "probe" || operation === "stock") throw new Error("GraphQL");
      return null;
    }
    return result.data;
  };
}

function counts(values) {
  const map = new Map();
  for (const value of values) {
    const label = typeof value === "string" && /^[\w .+-]{1,32}$/.test(value) ? value : "unknown";
    map.set(label, (map.get(label) ?? 0) + 1);
  }
  return Object.fromEntries(map);
}

function summarize(rows) {
  const sum = (field) => rows.reduce((total, row) => total + (row[field] ?? 0), 0);
  const declared = rows.filter((a) => a.declaredStock != null);
  const conventional = rows.filter((a) => a.declaredStock === null);
  return {
    auctions: rows.length, products: new Set(rows.map((a) => a.product?.id).filter(Boolean)).size,
    types: counts(rows.map((a) => a.product?.type?.value)),
    drm: counts(rows.map((a) => a.product?.drm?.slug)),
    regions: counts(rows.flatMap((a) => a.product?.regions?.map((r) => r?.code) ?? [])),
    currencies: counts(rows.map((a) => a.price?.currency)),
    status: counts(rows.map((a) => a.status)),
    enabled: rows.filter((a) => a.enabled).length,
    hidden: rows.filter((a) => a.hidden).length, blocked: rows.filter((a) => a.blocked).length,
    onHand: sum("onHand"), onHold: sum("onHold"), unitsSold: sum("unitsSold"),
    noDeclaration: conventional.length, declaredListings: declared.length,
    positiveDeclarations: declared.filter((a) => a.declaredStock > 0).length,
    declaredStock: sum("declaredStock"),
  };
}

export async function inspectSeller(read, report, catalogOnly = false) {
  const probe = await read("probe");
  if (!probe?.__typename) throw new Error("GraphQL");
  report.probe = "ok";
  const schema = await read("schema");
  const names = (type) => type?.fields?.map((f) => f.name);
  const fields = names(schema?.product);
  const queryNames = names(schema?.__schema?.queryType);
  report.schema = {
    available: Boolean(queryNames),
    operations: queryNames?.filter((n) => ["S_products", "S_product", "S_stock", "S_keys",
      "P_apiCallbacks", "P_declaredStockResult"].includes(n)),
    product: fields?.filter((n) => ["name", "slug", "drm", "type", "regions", "isSellable",
      "description", "image", "images", "edition", "platform", "languages"].includes(n)),
    region: names(schema?.region),
    key: names(schema?.key)?.filter((n) => ["id", "state", "deletable", "format"].includes(n)),
    states: schema?.states?.enumValues?.map((e) => e.name),
  };

  const rows = await stockPages(read, "stock");
  report.complete = true;
  report.stock = summarize(rows);
  if (catalogOnly) return rows;

  const catalog = await read("catalog");
  report.catalog = Array.isArray(catalog?.S_products?.edges);
  const id = rows.find((a) => a.product?.id)?.product.id ?? catalog?.S_products?.edges?.[0]?.node?.id;
  if (id) {
    const operation = fields && !fields.includes("isSellable") ? "productId" : "product";
    const product = (await read(operation, { id }))?.S_product;
    report.product = product?.id === id;
    report.isSellableRead = report.product && typeof product.isSellable === "boolean";
  }
  report.callbacks = callbackSummary(await read("callbacks"));
  if (report.complete) report.keys = await activeKeys(read, rows);
  return rows;
}

async function stockPages(read, operation) {
  const rows = [];
  const seen = new Set();
  const cursors = new Set();
  let after = null;
  for (let page = 0; page < 100; page++) {
    const stock = (await read(operation, { after }))?.S_stock;
    if (!Array.isArray(stock?.edges) || typeof stock.pageInfo?.hasNextPage !== "boolean") {
      throw new Error("GraphQL");
    }
    for (const { node } of stock.edges) {
      if (!node.id || seen.has(node.id)) throw new Error("Pagination");
      seen.add(node.id);
      rows.push(node);
    }
    if (!stock.pageInfo.hasNextPage) return rows;
    after = stock.pageInfo.endCursor;
    if (!stock.edges.length || !after || cursors.has(after)) throw new Error("Pagination");
    cursors.add(after);
  }
  throw new Error("Pagination");
}

export async function inspectDeclaredStatus(read) {
  const root = await read("root");
  const rows = await stockPages(read, "declarations");
  const counts = { conventional: 0, zero: 0, positive: 0 };
  for (const { declaredStock } of rows) {
    if (declaredStock === null) counts.conventional++;
    else if (declaredStock === 0) counts.zero++;
    else if (Number.isSafeInteger(declaredStock) && declaredStock > 0) counts.positive++;
    else throw new Error("GraphQL");
  }
  return {
    operations: root?.__schema?.queryType?.fields?.map(f => f.name) ?? null,
    auctions: rows.length, ...counts,
    callbacks: callbackSummary(await read("callbacks")),
    accountActivation: "unconfirmed",
  };
}

// Piloto local. Nunca consultar S_keys nem corpos de callbacks.
export async function readSellerCatalog(report) {
  const env = localConfig();
  const read = await authenticate(env, report);
  const rows = await inspectSeller(read, report, true);
  if (!report.complete) throw new Error("Pagination");
  const { accountRef } = createJiti(import.meta.url)("../src/lib/eneba/account.ts");
  const scope = { environment: "production", accountRef: accountRef("production", env.ENEBA_PROD_AUTH_ID) };
  return { scope, rows: rows.map(row => ({ ...row, ...scope })) };
}

// Só metadados locais e nenhuma inicialização automática de modelos.
async function compareDestination(rows, env) {
  const load = createJiti(import.meta.url, { tsconfigPaths: true, tryNative: false });
  const { buildPlan } = load("../src/lib/eneba/catalogImport.ts");
  const { accountRef } = load("../src/lib/eneba/account.ts");
  const client = new MongoClient(getStagingUri(env), { serverSelectionTimeoutMS: 8000 });
  try {
    const destination = await client.db().collection("products").find({}, {
      projection: { name: 1, platform: 1, regionPreset: 1, eneba: 1, salePrice: 1 },
    }).toArray();
    const scope = { environment: "production", accountRef: accountRef("production", env.ENEBA_PROD_AUTH_ID) };
    const plan = buildPlan(rows.map((row) => ({ ...row, ...scope })), destination, scope);
    const groups = new Map();
    for (const p of plan.filter(p => p.action === "review")) {
      const group = [p.regions.join("+"), ...[...p.reasons].sort()].join(" / ");
      groups.set(group, (groups.get(group) ?? 0) + 1);
    }
    return {
      reviewGroups: Object.fromEntries([...groups].sort()),
      reviewDrafts: plan.filter(p => p.reviewDraft).length,
      reviewBlocked: plan.filter(p => p.action === "review" && !p.canImport).length,
      existingProducts: destination.length,
      actions: counts(plan.map((p) => p.action)),
      reasons: counts(plan.flatMap((p) => p.reasons)),
      linked: plan.filter((p) => p.linked).length,
    };
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = { oauth: false, complete: false };
  try {
    const mode = process.argv[2];
    if (process.argv.length !== 3 || !["--check-config", "--probe", "--read-only", "--catalog-only", "--declared-status"].includes(mode)) throw new Error();
    if (mode === "--declared-status") {
      const read = await authenticate(localConfig(), report);
      report.oauth = true;
      const status = await inspectDeclaredStatus(read);
      Object.assign(report, status);
      report.complete = Boolean(status.callbacks.valid && status.operations);
      if (!report.complete) process.exitCode = 1;
    } else if (mode === "--check-config") localConfig();
    else {
      const env = localConfig();
      const read = await authenticate(env, report);
      report.oauth = true;
      if (mode === "--probe") {
        if (!(await read("probe"))?.__typename) throw new Error("GraphQL");
        report.probe = "ok";
      } else {
        const catalogOnly = mode === "--catalog-only";
        const rows = await inspectSeller(read, report, catalogOnly);
        if (report.complete) report.destination = await compareDestination(rows, env);
        if (!report.complete || (!catalogOnly && (!report.keys?.complete || !report.callbacks?.valid))) process.exitCode = 1;
      }
    }
  } catch (error) {
    report.failure = /^(HTTP \d{3}|GraphQL|Pagination)$/.test(error.message)
      ? error.message : "Configuração, ligação ou resposta inválida";
    process.exitCode = 1;
  }
  if (process.argv[2] !== "--check-config") console.log(JSON.stringify(report, null, 2));
}
