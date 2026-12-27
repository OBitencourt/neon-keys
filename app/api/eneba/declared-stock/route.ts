import { accountRef, productionSeller } from "@/src/lib/eneba/account";
import { callbackSchema, processCallback } from "@/src/lib/eneba/callbacks";
import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";

export const runtime = "nodejs";

function isAuthorized(request: NextRequest, expected?: string): boolean {
  if (!expected?.trim() || expected.length > 255) return false;

  const authorization = request.headers.get("authorization");

  if (!authorization?.startsWith("Bearer ")) {
    return false;
  }

  const received = authorization.slice(7);

  const expectedHash = createHash("sha256")
    .update(expected)
    .digest();

  const receivedHash = createHash("sha256")
    .update(received)
    .digest();

  return timingSafeEqual(expectedHash, receivedHash);
}

export async function POST(request: NextRequest) {
  // 1. Autenticação do callback
  const production = process.env.ENEBA_ENV === "production";
  let account: string | null = null;
  if (production && process.env.ENEBA_PROD_CALLBACKS === "true" &&
      (process.env.ENEBA_PROD_CALLBACK_TOKEN?.length ?? 0) >= 32) {
    try { account = productionSeller().accountRef; } catch { account = null; }
  } else if (process.env.ENEBA_ENV === "sandbox" && process.env.VERCEL_ENV !== "production") {
    account = accountRef("sandbox", process.env.ENEBA_AUTH_ID);
  }
  if (!account || !isAuthorized(request, production ? process.env.ENEBA_PROD_CALLBACK_TOKEN : process.env.ENEBA_CALLBACK_TOKEN)) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 },
    );
  }

  // 2. Validação do payload
  const parsed = callbackSchema.safeParse(
    await request.json().catch(() => null),
  );

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid callback payload" },
      { status: 400 },
    );
  }

  try {
    const result = await processCallback(parsed.data, account, production ? "production" : "sandbox");
    const headers = { "Cache-Control": "private, no-store" };
    if (result.action === "CANCEL") return new NextResponse(null, { status: 200, headers });
    return NextResponse.json(result, { headers });
  } catch {
    return NextResponse.json({ error: "Callback processing failed" }, { status: 503 });
  }
}
