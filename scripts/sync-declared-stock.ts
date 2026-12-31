// Execução manual apenas após autorização de escrita na Sandbox e na base isolada.
import { createRequire } from "node:module";
import { createJiti } from "jiti";
import { getStagingUri } from "./testDatabase.mjs";

async function main() {
  if (process.argv[2] !== "--sandbox" || process.env.VERCEL || process.env.CI ||
      process.env.ENEBA_ENV !== "sandbox" || process.env.ENEBA_AUTH_ID === "local-only" ||
      process.env.ENEBA_STOCK_SYNC_ENABLED !== "true") throw new Error("Disabled");
  getStagingUri();
  const load = createJiti(import.meta.url, { tsconfigPaths: true, tryNative: false,
    virtualModules: { "server-only": createRequire(import.meta.url)("server-only") } });
  const { client } = load("../src/lib/mongodb");
  try {
    const { processStockQueue } = load("../src/lib/eneba/stockQueue");
    const result = await processStockQueue();
    console.log(result);
    if (result.failed || result.superseded) process.exitCode = 1;
  } finally {
    await client.close();
  }
}

main().catch(() => {
  console.error("Sincronização bloqueada ou incompleta.");
  process.exitCode = 1;
});
