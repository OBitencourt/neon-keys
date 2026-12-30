import { createRequire } from "node:module";
import { createJiti } from "jiti";
import mongoose from "mongoose";
import { z } from "zod";
import { readSellerCatalog } from "./diagnose-eneba-production.mjs";
import { getStagingUri } from "./testDatabase.mjs";

// Usar apenas num terminal local autorizado com configuração comercial isolada.
const load = createJiti(import.meta.url, { tsconfigPaths: true, tryNative: false,
  nativeModules: ["mongoose", "mongodb"],
  virtualModules: { "server-only": createRequire(import.meta.url)("server-only") },
});

async function main() {
  const [command, target, ...extra] = process.argv.slice(2);
  if (process.env.VERCEL || process.env.CI || extra.length) throw new Error("Invalid operator context");
  const { productionSeller } = load("../src/lib/eneba/account");
  const staging = command === "import-staging" && target === "--approved-metadata-only";
  if (staging) {
    if (process.env.VERCEL_ENV || process.env.ENEBA_ENV !== "sandbox") throw new Error("Invalid staging scope");
    getStagingUri();
  } else productionSeller();
  if (command === "register" && target === "--confirm-production") {
    if (process.env.MONGODB_URI) throw new Error("Registration requires no database credentials");
    const { configureAccount } = load("../src/lib/eneba/declaration");
    return await configureAccount("register");
  }
  mongoose.set("autoIndex", false);
  mongoose.set("autoCreate", false);
  const { client } = load("../src/lib/mongodb");
  try {
    if (staging) {
      const { stagingCatalog } = load("../src/lib/eneba/commercialCatalog");
      const { rows, scope } = await readSellerCatalog({});
      const result = await stagingCatalog(rows, scope);
      if (result.failed) process.exitCode = 1;
      return result;
    }
    if (command === "plan" || command === "import") {
      if (target !== "all" && !z.uuid().safeParse(target).success) throw new Error("Select an auction or all");
      const { commercialCatalog } = load("../src/lib/eneba/commercialCatalog");
      const result = await commercialCatalog(command === "import", target === "all" ? undefined : target);
      if (result.failed) process.exitCode = 1;
      return result;
    }
    const { configureAccount, manageDeclaration } = load("../src/lib/eneba/declaration");
    if (command === "enable" && target === "--confirm-account-wide") return await configureAccount("enable");
    if (["inspect", "zero", "rollback", "reconcile", "link"].includes(command)) {
      return await manageDeclaration(command, target);
    }
    throw new Error("Invalid command");
  } finally { await client.close(); }
}

main().then(result => console.log(result)).catch(error => {
  // Apenas mensagens fixas dos serviços. Não imprimir payloads, URIs ou respostas.
  const reason = error instanceof Error ? error.message : "";
  const safe = /^(Eneba |Invalid |Missing |Unexpected |Account |Listing |Commercial |Unverified |Pilot |Expected |Pending |Callback |Registration |Activation |Declaration |Reconciliation |Changed |Concurrent |Verify |No intent |Unique |Incomplete |Ambiguous |Select )[-A-Za-z0-9_ ()]{1,90}$/;
  console.error(safe.test(reason) ? reason : "Falha de configuração, comunicação ou validação. Verifique o estado antes de repetir.");
  process.exitCode = 1;
});
