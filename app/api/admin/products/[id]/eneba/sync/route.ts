import { NextRequest, NextResponse } from "next/server";
import { isValidObjectId } from "mongoose";
import { z } from "zod";

import { getAdminAccess } from "@/src/lib/admin/acess";
import { syncNewProductToEneba } from "@/src/lib/eneba/syncNewProduct";

export const runtime = "nodejs";

const syncSchema = z
  .object({
    confirmRegion: z.boolean().optional().default(false),
  })
  .strict();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { isAdmin } = await getAdminAccess();

  if (!isAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await context.params;

  if (!isValidObjectId(id)) {
    return NextResponse.json({ error: "Invalid product ID" }, { status: 400 });
  }

  const body = await request.json().catch(() => ({}));

  const parsed = syncSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  try {
    const result = await syncNewProductToEneba(id, {
      confirmRegion: parsed.data.confirmRegion,
    });

    return NextResponse.json(result);
  } catch {
    console.error("Eneba sync failed");

    return NextResponse.json(
      { error: "Unable to synchronize product" },
      { status: 502 },
    );
  }
}
