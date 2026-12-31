import { MongoClient, ObjectId } from "mongodb";
import { getStagingUri } from "./testDatabase.mjs";

// Sonda opcional só de leitura. Não cria coleções nem documentos de teste.
async function main() {
  const client = new MongoClient(getStagingUri());
  try {
    await client.withSession((session) =>
      session.withTransaction(async () => {
        await client.db().collection("products").findOne(
          { _id: new ObjectId() }, { projection: { _id: 1 }, session },
        );
      }, { readConcern: { level: "snapshot" } }),
    );
    console.log("Isolated MongoDB snapshot read succeeded.");
  } finally {
    await client.close();
  }
}

main().catch(() => {
  console.error("Isolated MongoDB snapshot read failed.");
  process.exitCode = 1;
});
