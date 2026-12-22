import { MongoClient } from "mongodb";

// A autorização humana é necessária antes de utilizar a opção de escrita.
export function getStagingUri(env = process.env) {
  const uri = env.MONGODB_URI;
  if (!uri || process.env.VERCEL_ENV === "production" || env.VERCEL_ENV === "production") {
    throw new Error("Missing staging configuration");
  }
  const client = new MongoClient(uri);
  if (
    !client.options.srvHost?.endsWith(".mongodb.net") ||
    client.db().databaseName !== "neonkeys-staging"
  ) {
    throw new Error("Only Atlas neonkeys-staging is allowed");
  }
  return uri;
}
