import mongoose from "mongoose";
import { MongoClient } from "mongodb";

const uri = process.env.MONGODB_URI;

if (!uri) {
  throw new Error("MONGODB_URI is required");
}

declare global {
  var mongoClient: MongoClient | undefined;
}

export const client = global.mongoClient ?? new MongoClient(uri);
export const db = client.db();

// Validar antes de qualquer ligação, incluindo as consultas do Better Auth.
const isStaging =
  process.env.VERCEL_ENV === "preview" || process.env.NODE_ENV === "development";

if (
  isStaging &&
  (db.databaseName !== "neonkeys-staging" ||
    !client.options.srvHost?.endsWith(".mongodb.net"))
) {
  throw new Error("Development and Preview require the shared Atlas staging database");
}

if (
  process.env.VERCEL_ENV === "production" &&
  ["neonkeys-staging", "neonkeys-test"].includes(db.databaseName)
) {
  throw new Error("Production requires a separate database");
}

if (process.env.NODE_ENV !== "production") {
  global.mongoClient = client;
}

// Para o Better Auth e queries diretas
export async function getDb() {
  await client.connect();
  return db;
}

// Para os modelos Mongoose: liga o Mongoose a este mesmo cliente
export async function connectDB() {
  await client.connect();

  if (mongoose.connection.readyState === 0) {
    mongoose.connection.setClient(client);
  }

  return db;
}
