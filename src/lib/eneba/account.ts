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
