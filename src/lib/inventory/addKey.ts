import "server-only";

import { Types, type ClientSession } from "mongoose";
import { connectDB } from "@/src/lib/mongodb";

import { inventoryTransaction } from "./reservations";
import { markStockChanged } from "./stockChange";
import { ProductModel } from "@/src/models/product";
import { ProductKeyModel } from "@/src/models/productKey";

import {
  encryptKey,
  getKeyFingerprint,
} from "./encryption";

export async function insertProductKeys(productId: string, keys: string[], session: ClientSession) {
  if (!keys.length) return;
  const documents = keys.map((value) => ({
    productId,
    encryptedKey: encryptKey(value.trim()),
    fingerprint: getKeyFingerprint(value.trim()),
    status: "available",
  }));
  await ProductKeyModel.insertMany(documents, { session, ordered: true });
  await markStockChanged(productId, session);
}

interface AddKeyInput {
  productId: string;
  key: string;
}

export async function addKey({
  productId,
  key,
}: AddKeyInput) {
  await connectDB();

  if (!Types.ObjectId.isValid(productId)) {
    throw new Error("Invalid product ID");
  }

  const normalizedKey = key.trim();

  if (!normalizedKey) {
    throw new Error("Key cannot be empty");
  }

  await ProductKeyModel.init();
  try {
    const created = await inventoryTransaction(async session => {
      const product = await ProductModel.exists({ _id: productId, source: "manual" }).session(session);
      if (!product) throw new Error("Manual product not found");
      const [row] = await ProductKeyModel.create([{
        productId, encryptedKey: encryptKey(normalizedKey),
        fingerprint: getKeyFingerprint(normalizedKey), status: "available",
      }], { session });
      await markStockChanged(productId, session);
      return row;
    });

    return {
      id: created._id.toString(),
      productId,
      status: created.status,
    };
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000
    ) {
      throw new Error("This key is already registered");
    }

    throw error;
  }
}