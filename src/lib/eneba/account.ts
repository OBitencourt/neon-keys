import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { productionDatabase } from "../databaseScope";

// Identificador local da credencial de vendedor. Uma rotação do Auth ID
// exige reconciliação explícita. Nunca guardar o Auth ID no Product.
export function accountRef(environment: "sandbox" | "production", authId?: string) {
  if (!authId?.trim()) return null;
  return createHash("sha256").update(environment + ":" + authId).digest("hex");
}

export function matchesSandbox(mapping: { environment?: string; accountRef?: string } | null, id?: string) {
  const account = accountRef("sandbox", id);
  return Boolean(account && mapping?.environment === "sandbox" && mapping.accountRef === account);
}

export function productionSeller(env = process.env) {
  const account = accountRef("production", env.ENEBA_AUTH_ID);
  if (env.ENEBA_ENV !== "production" || env.VERCEL_ENV !== "production" ||
      !account || !env.ENEBA_AUTH_SECRET?.trim()) {
    throw new Error("Invalid Eneba production scope");
  }
  // Operações de conta não usam inventário nem recebem credenciais Atlas.
  const accountOnly = !env.VERCEL && !env.CI && !env.MONGODB_URI &&
    (env.ENEBA_PROD_OPERATION === "register" || env.ENEBA_PROD_OPERATION === "enable");
  const database = accountOnly ? "" : productionDatabase(env).database;
  return { environment: "production" as const, accountRef: account, database };
}

export function callbacksEnabled(env = process.env) {
  const token = env.ENEBA_CALLBACK_TOKEN;
  return env.ENEBA_CALLBACKS_ENABLED === "true" && !!token?.trim() && token.length <= 255 &&
    (env.ENEBA_ENV === "production" ? env.VERCEL_ENV === "production" && token.length >= 32
      : env.ENEBA_ENV === "sandbox" && env.VERCEL_ENV !== "production");
}

export function productionCallbackUrl(env = process.env) {
  const origin = env.BETTER_AUTH_URL;
  if (!origin || !/^https:\/\/[^\s/?#@\\]+\/?$/.test(origin)) throw new Error("Invalid callback origin");
  const url = new URL(origin);
  if (url.port || !url.hostname.includes(".") || isIP(url.hostname) || url.hostname.endsWith(".vercel.app")) {
    throw new Error("Invalid callback origin");
  }
  return new URL("/api/eneba/declared-stock", url).href;
}

export function canActivateImport(mapping?: { environment?: string; accountRef?: string;
  imported?: boolean; status?: string; syncEnabled?: boolean; productId?: string; auctionId?: string } | null) {
  if (mapping?.environment !== "production" || !/^[a-f\d]{64}$/.test(mapping.accountRef ?? "") ||
      ![mapping.productId, mapping.auctionId].every(id => !!id && /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id))) {
    return false;
  }
  // Visibilidade local de metadados importados. O Preview não precisa de credenciais comerciais.
  if (mapping.imported && mapping.status === "unpublished" && mapping.syncEnabled === false) {
    const seller = process.env.ENEBA_ENV === "production" ? accountRef("production", process.env.ENEBA_AUTH_ID) : null;
    return seller ? mapping.accountRef === seller : process.env.VERCEL_ENV !== "production";
  }
  try {
    return mapping.accountRef === productionSeller().accountRef;
  } catch {
    return false;
  }
}
