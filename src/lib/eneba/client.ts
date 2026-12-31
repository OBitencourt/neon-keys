import "server-only";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";
import { callbacksEnabled, productionSeller } from "./account";

const SANDBOX_CLIENT_ID =
  "917611c2-70a5-11e9-00c4-ee691bb8bfaa";

const SANDBOX_URL = "https://api-sandbox.eneba.com";

interface TokenResponse {
  access_token: string;
  expires_in: number;
  token_type: string;
}

interface GraphQLError {
  message: string;
  extensions?: {
    code?: string;
  };
}

interface GraphQLResponse<T> {
  data?: T;
  errors?: GraphQLError[];
}

let cachedToken: {
  value: string;
  expiresAt: number;
} | null = null;

let pendingToken: Promise<string> | null = null;
let tokenScope = "";

function getConfig() {
  if (process.env.ENEBA_ENV === "production") {
    productionSeller(process.env);
    const clientId = process.env.ENEBA_CLIENT_ID;
    if (!clientId || createHash("sha256").update(clientId).digest("hex") !==
        "0a46b003b11ef18ab3985aac7a2d66e9b7aab44b87bc836ed1cfbe9ac0342f3a") {
      throw new Error("Invalid production client");
    }
    return {
      authUrl: "https://user.eneba.com/oauth/token", apiUrl: "https://api.eneba.com/",
      clientId, authId: process.env.ENEBA_AUTH_ID!, authSecret: process.env.ENEBA_AUTH_SECRET!,
    };
  }
  if (process.env.ENEBA_ENV !== "sandbox" || process.env.VERCEL_ENV === "production") {
    throw new Error("Eneba is restricted to sandbox");
  }

  const authId = process.env.ENEBA_AUTH_ID;
  const authSecret = process.env.ENEBA_AUTH_SECRET;

  const clientId = process.env.ENEBA_CLIENT_ID || SANDBOX_CLIENT_ID;
  if (!authId || !authSecret || clientId !== SANDBOX_CLIENT_ID) {
    throw new Error("Eneba credentials are not configured");
  }

  return {
    authUrl: SANDBOX_URL + "/oauth/token", apiUrl: SANDBOX_URL + "/graphql/", clientId,
    authId,
    authSecret,
  };
}

// Nunca propagar o corpo remoto. Um 403 por si só não identifica uma restrição de IP.
class HttpFailure extends Error {
  constructor(operation: string, readonly http: number, readonly evidence: string | null) {
    super(`Eneba ${operation} failed (HTTP ${http})`);
  }
}

function ipDenial(text: string) {
  return text.match(/\bip(?: address)? (?:is )?(?:not (?:allowed|whitelisted|allowlisted|(?:in|on) (?:the |your )?(?:ip )?(?:allow|white) ?list)|blocked|denied)\b/i)?.[0] ?? null;
}

// Apenas a sonda de administrador. Nunca devolver HTML, mensagens livres ou cabeçalhos arbitrários.
function denialDetails(response: Response, body: string) {
  const type = response.headers.get("content-type") ?? "";
  const text = body.replace(/<[^>]{1,512}>/g, " ").replace(/\s+/g, " ");
  const ip = text.match(/\b(?:your|client|source) ip(?: address)?[: ]+(?:click to reveal )?([a-f\d:.]{3,45})/i)?.[1];
  const reportedIp = ip && isIP(ip) ? ip : null;
  const ray = response.headers.get("cf-ray") ?? "";
  const requestId = response.headers.get("x-request-id") ?? response.headers.get("x-correlation-id") ?? "";
  const evidence = ipDenial(reportedIp ? text.replace(" " + reportedIp + " ", " ") : text);
  const message = text.match(/\b(?:access denied|forbidden|insufficient scope|missing permission|invalid token|token (?:has )?expired|bad credentials)\b/i)?.[0] ?? null;
  return {
    at: new Date().toISOString(),
    format: type.includes("html") ? "html" : type.includes("json") ? "json" : "other",
    cfRay: /^[a-f\d]{16,32}(?:-[a-z]{3})?$/i.test(ray) ? ray : null,
    requestId: /^(?:[a-f\d]{16,32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i.test(requestId) ? requestId : null,
    reportedIp,
    mentionsIpList: /\b(?:allow|white) ?list(?:ed|ing)?\b/i.test(text),
    message: evidence ?? message,
  };
}

async function checkHttp(response: Response, operation: string) {
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new HttpFailure(operation, response.status, ipDenial(text));
  }
}

async function requestToken(cache = true): Promise<string> {
  const { authUrl, authId, authSecret, clientId } = getConfig();

  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: "api_consumer",
    id: authId,
    secret: authSecret,
  });

  const response = await fetch(authUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });

  await checkHttp(response, "authentication");

  const data = (await response.json()) as TokenResponse;

  if (!data.access_token || !Number.isFinite(data.expires_in) || data.expires_in <= 0 ||
      (data.token_type && data.token_type.toLowerCase() !== "bearer")) {
    throw new Error("Invalid Eneba token response");
  }

  if (cache) cachedToken = {
    value: data.access_token,
    expiresAt:
      Date.now() +
      Math.max(0, data.expires_in - 60) * 1000,
  };

  return data.access_token;
}

async function getAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) {
    return cachedToken.value;
  }

  if (!pendingToken) {
    pendingToken = requestToken().finally(() => {
      pendingToken = null;
    });
  }

  return pendingToken;
}

async function executeGraphQL<T>(
  query: string,
  variables: Record<string, unknown>,
  retryAuth: boolean,
): Promise<T> {
  const { apiUrl, authId, authSecret } = getConfig();
  const scope = createHash("sha256").update(JSON.stringify([apiUrl, authId, authSecret])).digest("hex");
  if (scope !== tokenScope) {
    if (pendingToken) throw new Error("Seller configuration changed");
    cachedToken = null;
    tokenScope = scope;
  }
  const token = await getAccessToken();

  const response = await sendQuery(apiUrl, token, query, variables);
  if (response.status === 401) {
    cachedToken = null;
    if (retryAuth) return executeGraphQL<T>(query, variables, false);
  }
  return readResponse<T>(response);
}

function sendQuery(apiUrl: string, token: string, query: string, variables: Record<string, unknown>) {
  return fetch(apiUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query,
      variables,
    }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
}

async function readResponse<T>(response: Response) {
  await checkHttp(response, "GraphQL request");
  const result =
    (await response.json()) as GraphQLResponse<T>;

  if (result.errors?.length) {
    const evidence = ipDenial(result.errors[0]?.message ?? "");
    if (evidence) throw new HttpFailure("GraphQL request", response.status, evidence);
    const code = result.errors[0]?.extensions?.code;
    throw new Error("Eneba GraphQL returned errors" +
      (code && /^[A-Z_]{2,60}$/.test(code) ? " " + code : ""));
  }

  if (!result.data) {
    throw new Error("Eneba returned an empty response");
  }

  return result.data;
}

// Uma sessão nova para a sonda, sem substituir o token partilhado nem aceitar GraphQL do pedido.
export async function inspectSellerAccess(auctionId: string) {
  const completed: string[] = [];
  let step = "configuration";
  let upstream: ReturnType<typeof denialDetails> | undefined;
  try {
    if (process.env.VERCEL !== "1" || process.env.ENEBA_ENV !== "production") throw new Error();
    const { apiUrl } = getConfig();
    step = "oauth";
    const token = await requestToken(false);
    completed.push(step);
    const read = async (query: string, variables = {}) => {
      const response = await sendQuery(apiUrl, token, query, variables);
      if (response.status === 403) {
        upstream = denialDetails(response, await response.text().catch(() => ""));
        throw new HttpFailure("GraphQL request", response.status, ipDenial(upstream.message ?? ""));
      }
      return readResponse<unknown>(response);
    };
    step = "graphql";
    z.object({ __typename: z.string().min(1) }).parse(await read("query { __typename }"));
    completed.push(step);
    step = "listings";
    const { S_stock: page } = z.object({ S_stock: z.object({
      edges: z.array(z.object({ node: z.object({ id: z.uuid() }) })).min(1).max(25),
      pageInfo: z.object({ hasNextPage: z.boolean() }),
    }) }).parse(await read(
      "query Listings { S_stock(first: 25) { edges { node { id } } pageInfo { hasNextPage } } }"));
    completed.push(step);
    step = "auction";
    const node = z.object({
      id: z.uuid(), enabled: z.boolean(), declaredStock: z.number().int().nonnegative().nullable(),
      status: z.enum(["ACTIVE", "INACTIVE", "CONFIRMATION_PENDING", "BLOCKED", "REJECTED", "DISABLED"]),
    });
    const { S_stock } = z.object({ S_stock: z.object({
      edges: z.array(z.object({ node })),
    }) }).parse(await read(`query Auction($id: S_Uuid!) {
      S_stock(stockId: $id, first: 2) { edges { node { id status enabled declaredStock } } }
    }`, { id: auctionId }));
    const [item] = S_stock.edges;
    if (S_stock.edges.length !== 1 || item.node.id !== auctionId) {
      return { success: false, completed, step, outcome: "not-found-or-ambiguous" };
    }
    completed.push(step);
    return { success: true, completed, listings: { sampled: page.edges.length, more: page.pageInfo.hasNextPage },
      auction: item.node };
  } catch (error) {
    const failure = error instanceof HttpFailure ? error : null;
    return { success: false, completed, step, http: failure?.http ?? null, upstream,
      outcome: failure?.evidence ? "ip-denied" : "inconclusive", evidence: failure?.evidence ?? null };
  }
}

export async function enebaGraphQL<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  // Uma mutação pode já ter sido aceite. Só repetir leituras explícitas.
  const read = /^\s*query\b/.test(query);
  if (process.env.ENEBA_ENV === "production" && !read) {
    const match = /^\s*mutation\s+(\w+)/.exec(query)?.[1];
    const operator = !process.env.VERCEL && process.env.ENEBA_PROD_OPERATION;
    const sync = process.env.ENEBA_STOCK_SYNC_ENABLED === "true" && callbacksEnabled(process.env);
    if (!(match === "SetStock" && (sync || operator === "zero" || operator === "rollback")) &&
        !(match === "EnableDeclaredStock" && operator === "enable") &&
        !(match === "RegisterCallback" && operator === "register" && callbacksEnabled(process.env))) {
      throw new Error("Eneba production mutation disabled");
    }
  }
  return executeGraphQL<T>(query, variables, read);
}
