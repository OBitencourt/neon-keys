import { NextRequest, NextResponse } from "next/server";
import { getAdminAccess } from "@/src/lib/admin/acess";

import { steamImages } from "@/src/lib/admin/steam";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const { isAdmin } = await getAdminAccess();

    if (!isAdmin) {
      return NextResponse.json(
        { error: "Forbidden" },
        { status: 403 },
      );
    }

    const rawId = request.nextUrl.searchParams.get("appId");

    if (!rawId || !/^[1-9]\d{0,9}$/.test(rawId)) {
      return NextResponse.json(
        { error: "Invalid Steam AppID" },
        { status: 400 },
      );
    }

    const appId = Number(rawId);

    if (!Number.isSafeInteger(appId) || appId > 4294967295) {
      return NextResponse.json(
        { error: "Invalid Steam AppID" },
        { status: 400 },
      );
    }

    return NextResponse.json(await steamImages(appId), { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    console.error("Steam image lookup failed");

    return NextResponse.json(
      { error: "Could not fetch Steam images" },
      { status: 500 },
    );
  }
}