import { createHash } from "node:crypto";
import { z } from "zod";
import { getAdminAccess } from "@/src/lib/admin/acess";
import { demoListings, demoScope } from "@/src/lib/eneba/catalogDemo";
import { demoAvailable, demoStore, demoWritesAllowed } from "@/src/lib/eneba/catalogStore";
import { importCatalog, type ImportRow } from "@/src/lib/eneba/catalogImport";

const input = z.object({
  action: z.enum(["preview", "simulate", "confirm"]).default("preview"),
  ids: z.array(z.string().startsWith("demo-")).max(demoListings.length).optional(),
  revision: z.string().length(64).optional(),
}).strict();

function view(plan: ImportRow[]) {
  // Apenas referências da demonstração. Nunca enviar a conta ou os documentos locais.
  const rows = plan.map((p) => ({
    id: p.auctionId, name: p.name, platform: p.platform ?? p.drm, drm: p.drm,
    region: p.regions.join(", "), type: p.type, status: p.commercialStatus,
    referencePrice: p.referencePrice, localPrice: p.localPrice,
    action: p.action, canImport: p.canImport, reviewDraft: p.reviewDraft, linked: p.linked, reasons: p.reasons, missing: p.missing,
  }));
  const revision = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  return { rows, revision, canPersist: demoWritesAllowed() };
}

export async function POST(request: Request) {
  const { isAdmin } = await getAdminAccess();
  if (!isAdmin) return new Response(null, { status: 403 });
  if (!demoAvailable()) return new Response(null, { status: 404 });
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("origin") !== new URL(request.url).origin) {
    return new Response(null, { status: 403 });
  }
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  const { action, ids, revision } = parsed.data;
  const persist = action === "confirm";
  if (persist && !demoWritesAllowed()) return new Response(null, { status: 403 });

  try {
    const store = await demoStore(persist);
    const preview = async () => view((await importCatalog(demoListings, demoScope, store)).plan);
    const initial = await preview();
    const headers = { "Cache-Control": "private, no-store" };
    if (action === "preview") return Response.json(initial, { headers });
    if (revision !== initial.revision) return new Response(null, { status: 409 });
    if (!ids?.length || new Set(ids).size !== ids.length ||
        ids.some((id) => !initial.rows.some((p) => p.id === id && p.canImport))) {
      return new Response(null, { status: 400 });
    }
    const { completed, failed } = await importCatalog(demoListings, demoScope, store, ids, false);
    return Response.json({ ...await preview(), completed, failed, persisted: persist }, { headers });
  } catch {
    return new Response(null, { status: 503 });
  }
}
