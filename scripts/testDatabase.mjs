import { MongoClient } from "mongodb";
import { nonProductionDatabase } from "../src/lib/databaseScope.ts";

// A autorização humana é necessária antes de utilizar a opção de escrita.
export function getStagingUri(env = process.env) {
  return testTarget(env).uri;
}

export function testTarget(env = process.env) {
  const uri = env.MONGODB_URI;
  if (!uri || process.env.VERCEL_ENV === "production" || env.VERCEL_ENV === "production") {
    throw new Error("Missing staging configuration");
  }
  const { database, host } = nonProductionDatabase(env);
  const client = new MongoClient(uri);
  if (client.options.srvHost !== host || client.db().databaseName !== database) {
    throw new Error("Unexpected non-production destination");
  }
  return { uri, database };
}
