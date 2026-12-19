import dotenv from "dotenv";
import { MongoClient } from "mongodb";

// Não carregar o .env da aplicação nem usar MONGODB_URI como alternativa.
export function getTestDatabaseUri() {
  dotenv.config({ path: ".env.test.local", quiet: true });
  const uri = process.env.MONGODB_TEST_URI;
  if (!uri || new MongoClient(uri).db().databaseName !== "neonkeys-test") {
    throw new Error("MONGODB_TEST_URI must target neonkeys-test");
  }
  return uri;
}
