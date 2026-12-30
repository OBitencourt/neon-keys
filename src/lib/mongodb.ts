import mongoose from "mongoose";
import { MongoClient } from "mongodb";
import { nonProductionTarget, productionDatabase } from "./databaseScope";

declare global {
  var neonMongo: { uri: string; client: MongoClient } | undefined;
}

function configuredClient() {
  const production = process.env.VERCEL_ENV === "production";
  // Sem destino independente, nem o Better Auth recebe um cliente no Preview/local.
  const target = production ? productionDatabase(process.env) : nonProductionTarget(process.env);
  if (!target) return null;
  const { database, host } = target;
  const uri = process.env.MONGODB_URI!;
  const client = !production && global.neonMongo?.uri === uri ? global.neonMongo.client : new MongoClient(uri);
  if (client.db().databaseName !== database || client.options.srvHost !== host) {
    throw new Error("Unexpected MongoDB destination");
  }
  if (!production) global.neonMongo = { uri, client };
  return client;
}

export const client = configuredClient();
export const db = client?.db();

// Para o Better Auth e queries diretas
export async function getDb() {
  if (!client || !db) throw new Error("Database access disabled in this environment");
  await client.connect();
  return db;
}

// Para os modelos Mongoose: liga o Mongoose a este mesmo cliente
export async function connectDB() {
  if (!client) throw new Error("Database access disabled in this environment");
  const database = await getDb();

  if (mongoose.connection.readyState === 0) {
    mongoose.connection.setClient(client);
  } else if (mongoose.connection.getClient() !== client) {
    throw new Error("Unexpected Mongoose client");
  }
  return database;
}
