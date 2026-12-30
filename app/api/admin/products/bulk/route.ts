import { Types, type ClientSession } from "mongoose";
import { z } from "zod";
import { getAdminAccess } from "@/src/lib/admin/acess";
import { catalogScope, localImports } from "@/src/lib/admin/catalog";
import { bulkIssue, type ImportedGame } from "@/src/lib/eneba/commercialReview";
import { inventoryTransaction } from "@/src/lib/inventory/reservations";
import { connectDB } from "@/src/lib/mongodb";
import { ProductModel } from "@/src/models/product";

const field = z.string().max(100);
const schema = z.object({
  action: z.enum(["approve", "activate", "deactivate"]),
  filters: z.object({ q: field, platform: field, status: field, filter: field, sort: field }).strict(),
  rows: z.array(z.object({
    id: z.string().regex(/^[a-f0-9]{24}$/), revision: z.iso.datetime().or(z.literal("")),
  }).strict()).min(1).max(1000).refine(rows => new Set(rows.map(r => r.id)).size === rows.length),
}).strict();

// Uma associação duplicada pode estar fora da pesquisa ou da seleção atual.
async function duplicateLinks(games: ImportedGame[], session: ClientSession) {
  const links = await ProductModel.aggregate<{ auctionId: string; productId: string }>([
    { $match: { "eneba.environment": "production", $or: [
      { "eneba.auctionId": { $in: games.map(g => g.eneba?.auctionId).filter(Boolean) } },
      { "eneba.productId": { $in: games.map(g => g.eneba?.productId).filter(Boolean) } },
    ] } },
    { $project: { auctionId: "$eneba.auctionId", productId: "$eneba.productId" } },
  ]).session(session);
  const conflicts = new Set<string>();
  const seen = new Set<string>();
  for (const link of links) {
    for (const ref of [link.auctionId, link.productId]) {
      if (seen.has(ref)) conflicts.add(ref);
      seen.add(ref);
    }
  }
  return conflicts;
}

export async function PATCH(request: Request) {
  if (!(await getAdminAccess()).isAdmin || request.headers.get("origin") !== new URL(request.url).origin ||
      request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return new Response(null, { status: 403 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  const { action, rows, filters } = parsed.data;
  const ids = rows.map(r => new Types.ObjectId(r.id));
  try {
    await connectDB();
    const result = await inventoryTransaction(async session => {
      const games = await ProductModel.aggregate<ImportedGame & { _id: Types.ObjectId }>([
        { $match: { _id: { $in: ids } } }, ...catalogScope(filters),
      ]).session(session);
      const byId = new Map(games.map(game => [String(game._id), game]));
      const conflicts = action === "deactivate" ? new Set<string>() : await duplicateLinks(games, session);
      const skipped = [];
      const changes = [];
      for (const { id, revision } of rows) {
        const game = byId.get(id);
        if (!game) {
          skipped.push({ id, name: id, reason: "Produto ausente ou fora dos filtros." });
          continue;
        }
        let reason;
        if (!(game.updatedAt instanceof Date) || game.updatedAt.toISOString() !== revision) {
          reason = "Alterado desde a seleção. Volte a verificar.";
        } else if (conflicts.has(game.eneba?.auctionId ?? "") || conflicts.has(game.eneba?.productId ?? "")) {
          reason = "Associação Eneba duplicada.";
        } else {
          reason = bulkIssue(game, action);
        }
        if (reason) skipped.push({ id, name: game.name ?? id, reason });
        else changes.push({ _id: game._id, updatedAt: game.updatedAt });
      }
      if (changes.length) {
        // Não enviar campos editoriais, preços ou configurações da Eneba para a escrita.
        const patch = action === "approve"
          ? { "eneba.commercialApproved": true, "eneba.reviewReasons": [] }
          : { status: action === "activate" ? "active" : "inactive" };
        const result = await ProductModel.updateMany({
          $or: changes, source: "manual", ...localImports,
        }, { $set: patch }, { session, runValidators: true });
        if (result.matchedCount !== changes.length) throw new Error("Stale selection");
      }
      return { changed: changes.length, skipped };
    });
    return Response.json(result);
  } catch {
    return Response.json({ error: "Não foi possível confirmar o lote. Atualize a tabela antes de repetir." }, { status: 409 });
  }
}
