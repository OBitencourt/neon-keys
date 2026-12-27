import { createHash } from "node:crypto";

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

// Sem valores por omissão para a conta comercial, nem reutilização dos segredos da Sandbox.
export function productionSeller(env = process.env) {
  const account = accountRef("production", env.ENEBA_PROD_AUTH_ID);
  const database = env.ENEBA_PROD_DATABASE;
  let uri: URL;
  try { uri = new URL(env.MONGODB_URI ?? ""); } catch { throw new Error("Invalid production database"); }
  if (env.VERCEL_ENV !== "production" || env.ENEBA_ENV !== "production" ||
      env.ENEBA_PROD_ENABLED !== "true" || !account || !env.ENEBA_PROD_AUTH_SECRET?.trim() ||
      env.ENEBA_AUTH_ID || env.ENEBA_AUTH_SECRET || env.ENEBA_CALLBACK_TOKEN ||
      !database || !/^[a-zA-Z0-9_-]+$/.test(database) || /staging/i.test(database) ||
      uri.protocol !== "mongodb+srv:" || !uri.hostname.endsWith(".mongodb.net") ||
      uri.hostname !== env.ENEBA_PROD_ATLAS_HOST || uri.pathname !== "/" + database) {
    throw new Error("Invalid Eneba production scope");
  }
  return { environment: "production" as const, accountRef: account, database };
}

export function canActivateImport(mapping?: { environment?: string; accountRef?: string;
  productId?: string; auctionId?: string } | null) {
  if (process.env.ENEBA_ENV === "sandbox" && process.env.VERCEL_ENV !== "production") {
    return matchesSandbox(mapping ?? null, process.env.ENEBA_AUTH_ID);
  }
  try {
    const seller = productionSeller();
    return mapping?.environment === seller.environment && mapping.accountRef === seller.accountRef &&
      [mapping.productId, mapping.auctionId].every(id => !!id && /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id));
  } catch {
    return false;
  }
}
