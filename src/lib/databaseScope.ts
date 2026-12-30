// Nome histórico da base comercial. Nunca a disponibilizar em Preview ou local.
const promotedDatabase = "neonkeys-staging";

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
  const target = atlasTarget(env);
  return target.database.toLowerCase() === promotedDatabase ? null : target;
}

export function nonProductionDatabase(env = process.env) {
  const target = nonProductionTarget(env);
  if (!target) throw new Error("Isolated non-production database required");
  return target;
}
