import { NextRequest, NextResponse } from "next/server";
import { Types } from "mongoose";

import { getAdminAccess } from "@/src/lib/admin/acess";
import { connectDB } from "@/src/lib/mongodb";
import { ProductModel } from "@/src/models/product";
import { ProductKeyModel } from "@/src/models/productKey";
import { inventoryTransaction } from "@/src/lib/inventory/reservations";
import { insertProductKeys } from "@/src/lib/inventory/addKey";
import { addKeysSchema } from "@/src/schemas/adminProducts";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(
  request: NextRequest,
  { params }: RouteContext,
) {
  const { isAdmin } = await getAdminAccess();

  if (!isAdmin) {
    return NextResponse.json(
      { error: "Forbidden" },
      { status: 403 },
    );
  }

  const { id } = await params;

  if (!Types.ObjectId.isValid(id)) {
    return NextResponse.json(
      { error: "ID inválido" },
      { status: 400 },
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = addKeysSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Chaves inválidas ou duplicadas no formulário",
        details: parsed.error.flatten(),
      },
      { status: 400 },
    );
  }

  try {
    await connectDB();
    await ProductKeyModel.init();
    const found = await inventoryTransaction(async (session) => {
      const product = await ProductModel.exists({ _id: id, source: "manual" }).session(session);
      if (!product) return false;
      await insertProductKeys(id, parsed.data.keys, session);
      return true;
    });
    if (!found) return NextResponse.json({ error: "Produto não encontrado" }, { status: 404 });
    return NextResponse.json({ success: true, added: parsed.data.keys.length });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === 11000) {
      return NextResponse.json({ error: "Uma das chaves já está registada." }, { status: 409 });
    }
    return NextResponse.json({ error: "Erro ao adicionar chaves" }, { status: 500 });
  }
}
