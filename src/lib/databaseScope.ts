// Nome histórico da base comercial. Nunca a disponibilizar em Preview ou local.
const promotedDatabase = "neonkeys-staging";

// Uma única ligação direta ao replica set Docker, sem descoberta de outros hosts.
export const localMongoUri = "mongodb://127.0.0.1:27017/neonkeys-local?replicaSet=rs0&directConnection=true";

function atlasTarget(env: NodeJS.ProcessEnv) {
  let uri: URL;
  try { uri = new URL(env.MONGODB_URI ?? ""); } catch { throw new Error("Invalid Atlas URI"); }
  if (uri.protocol !== "mongodb+srv:" || uri.port || uri.hash ||
      !/^[a-z0-9.-]+\.mongodb\.net$/i.test(uri.hostname) ||
      !/^\/[a-zA-Z0-9_-]+$/.test(uri.pathname)) {
    throw new Error("Expected an Atlas URI with an explicit database");
  }
  return { database: uri.pathname.slice(1), host: uri.hostname.toLowerCase() };
}

export function productionDatabase(env = process.env) {
  const target = atlasTarget(env);
  if (env.VERCEL_ENV !== "production" || env.NODE_ENV === "development" ||
      (target.database.toLowerCase() === promotedDatabase && env.VERCEL !== "1")) {
    throw new Error("Commercial database restricted to Vercel Production");
  }
  return target;
}

// Preview e desenvolvimento podem arrancar sem Atlas, mesmo com a URI antiga.
export function nonProductionTarget(env = process.env) {
  if (!env.MONGODB_URI || env.VERCEL_ENV === "production" ||
      env.ENEBA_ENV === "production" || env.STRIPE_LIVE_ENABLED === "true") return null;
  if (env.MONGODB_URI === localMongoUri) {
    if (env.VERCEL || env.VERCEL_ENV || env.CI || env.ENEBA_ENV !== "sandbox") return null;
    return { database: "neonkeys-local", host: "127.0.0.1" };
  }
  const target = atlasTarget(env);
  return target.database.toLowerCase() === promotedDatabase ? null : target;
}

export function matchesMongoTarget(client: import("mongodb").MongoClient,
  target: { database: string; host: string }) {
  if (client.db().databaseName !== target.database) return false;
  const { directConnection, replicaSet, hosts, srvHost } = client.options;
  if (target.host !== "127.0.0.1") return srvHost === target.host;
  return directConnection && replicaSet === "rs0" && hosts.length === 1 &&
    hosts[0].host === target.host && hosts[0].port === 27017;
}

export function nonProductionDatabase(env = process.env) {
  const target = nonProductionTarget(env);
  if (!target) throw new Error("Isolated non-production database required");
  return target;
}
