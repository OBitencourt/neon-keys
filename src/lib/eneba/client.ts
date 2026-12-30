import "server-only";
import { createHash } from "node:crypto";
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

async function requestToken(): Promise<string> {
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

  if (!response.ok) {
    throw new Error(
      `Eneba authentication failed (HTTP ${response.status})`,
    );
  }

  const data = (await response.json()) as TokenResponse;

  if (!data.access_token || !Number.isFinite(data.expires_in) || data.expires_in <= 0 ||
      (data.token_type && data.token_type.toLowerCase() !== "bearer")) {
    throw new Error("Invalid Eneba token response");
  }

  cachedToken = {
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

  const response = await fetch(apiUrl, {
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

  if (response.status === 401) {
    cachedToken = null;
    if (retryAuth) return executeGraphQL<T>(query, variables, false);
  }

  if (!response.ok) {
    throw new Error(
      `Eneba GraphQL request failed (HTTP ${response.status})`,
    );
  }

  const result =
    (await response.json()) as GraphQLResponse<T>;

  if (result.errors?.length) {
    const code = result.errors[0]?.extensions?.code;
    throw new Error("Eneba GraphQL returned errors" +
      (code && /^[A-Z_]{2,60}$/.test(code) ? " " + code : ""));
  }

  if (!result.data) {
    throw new Error("Eneba returned an empty response");
  }

  return result.data;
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
