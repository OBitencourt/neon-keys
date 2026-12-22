import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { z } from "zod";
import { getAdminAccess } from "@/src/lib/admin/acess";
import { getDb } from "@/src/lib/mongodb";
import { previewContent, type Game } from "@/src/lib/admin/steam";

const input = z.object({
  id: z.string().regex(/^[a-f0-9]{24}$/),
  candidate: z.number().int().positive().max(4294967295).optional(),
  action: z.enum(["preview", "apply"]).default("preview"),
  revision: z.string().length(64).optional(),
  rightsConfirmed: z.literal(true).optional(),
}).strict();

export async function POST(request: Request) {
  if (!(await getAdminAccess()).isAdmin ||
      request.headers.get("origin") !== new URL(request.url).origin ||
      !request.headers.get("content-type")?.startsWith("application/json")) {
    return new Response(null, { status: 403 });
  }
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  const { action, id, candidate, revision, rightsConfirmed } = parsed.data;
  if (action === "apply" && (!rightsConfirmed || !revision)) return new Response(null, { status: 403 });

  try {
    const products = (await getDb()).collection<Game & { updatedAt: Date; source: string }>("products");
    const filter = { _id: new ObjectId(id), source: "manual", type: "Game",
      "eneba.status": { $nin: ["published", "creating"] } };
    const game = await products.findOne(filter, { projection: {
      name: 1, type: 1, platform: 1, steamAppId: 1, updatedAt: 1, image: 1, heroImage: 1,
      description: 1, gallery: 1, "eneba.drm": 1, "eneba.imported": 1,
    } });
    if (!game) return new Response(null, { status: 404 });
    const data = await previewContent(game, candidate);
    const stamp = createHash("sha256").update(JSON.stringify([id, game.updatedAt, data])).digest("hex");
    const headers = { "Cache-Control": "private, no-store" };
    if (action === "preview") return Response.json({ ...data, revision: stamp }, { headers });
    if (stamp !== revision || !game.updatedAt || !data.selected || !Object.keys(data.additions).length) {
      return new Response(null, { status: 409 });
    }
    const result = await products.updateOne({ ...filter, updatedAt: game.updatedAt },
      { $set: { ...data.additions, updatedAt: new Date() } });
    return new Response(null, { status: result.matchedCount ? 204 : 409 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
