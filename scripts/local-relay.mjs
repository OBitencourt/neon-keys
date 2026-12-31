import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { localMongoUri, nonProductionDatabase } from "../src/lib/databaseScope.ts";

// O túnel só deve apontar para 3101. A aplicação Next em 3100 continua privada.
const env = process.env;
if (env.MONGODB_URI !== localMongoUri || !nonProductionDatabase() ||
    env.ENEBA_CALLBACKS_ENABLED !== "true" || !env.ENEBA_AUTH_ID ||
    !/^[!-~]{32,255}$/.test(env.ENEBA_CALLBACK_TOKEN ?? "")) {
  throw new Error("Configuração local de callbacks em falta");
}
const expected = Buffer.from("Bearer " + env.ENEBA_CALLBACK_TOKEN);
const path = "/api/eneba/declared-stock";
const file = new URL("../.neon-keys-pilots/sandbox-verification.txt", import.meta.url);
const verification = existsSync(file) ? readFileSync(file) : null;
if (verification?.equals(readFileSync(new URL("../public/eneba-verification.txt", import.meta.url)))) {
  throw new Error("Usar apenas o ficheiro de verificação da Sandbox");
}

const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (verification && req.method === "GET" && req.url === "/eneba-verification.txt") {
    return res.writeHead(200, { "Content-Type": "text/plain" }).end(verification);
  }
  if (req.method !== "POST" || req.url !== path) return res.writeHead(404).end();
  const auth = Buffer.from(req.headers.authorization ?? "");
  if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return res.writeHead(401).end();
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 65536) return res.writeHead(413).end();
      chunks.push(chunk);
    }
    const reply = await fetch("http://127.0.0.1:3100" + path, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(55000),
      headers: { "Content-Type": "application/json", Authorization: req.headers.authorization },
      body: Buffer.concat(chunks),
    });
    if (reply.status !== 200) return res.writeHead(reply.status).end();
    const text = await reply.text();
    if (!text) return res.writeHead(200).end();
    if (!reply.headers.get("content-type")?.startsWith("application/json")) throw new Error();
    res.writeHead(200, { "Content-Type": "application/json" }).end(text);
  } catch {
    res.writeHead(502).end();
  }
});
server.listen(3101, "127.0.0.1", () => console.log("Entrada local de callbacks em 127.0.0.1:3101"));
