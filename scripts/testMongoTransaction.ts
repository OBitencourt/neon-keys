import mongoose from "mongoose";
import { getTestDatabaseUri } from "./testDatabase.mjs";

async function main() {
  await mongoose.connect(getTestDatabaseUri());

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const result = await mongoose.connection.db!.admin().command({
        ping: 1,
      });

      console.log("MongoDB conectado:", result.ok);

      // Operação de escrita dentro da transação
      await mongoose.connection
        .collection("transaction_tests")
        .insertOne(
          {
            testedAt: new Date(),
            status: "success",
          },
          { session },
        );
    });

    console.log("✅ Transação concluída com sucesso!");
  } finally {
    await session.endSession();
    await mongoose.disconnect();
  }
}

main().catch(() => {
  console.error("Transaction test failed. Check MONGODB_TEST_URI and transaction support.");
  process.exitCode = 1;
});
