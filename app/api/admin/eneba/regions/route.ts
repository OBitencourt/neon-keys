import { ObjectId } from "mongodb";
import { z } from "zod";
import { getAdminAccess } from "@/src/lib/admin/acess";
import { getDb, client } from "@/src/lib/mongodb";
import { isCountryCode, ALL_COUNTRIES } from "@/src/config/regions";

const schema = z.object({
  rows: z.array(z.object({
    id: z.string().regex(/^[a-f0-9]{24}$/), revision: z.iso.datetime(), confirmed: z.literal(true),
  }).strict()).min(2).max(25),
  countries: z.array(z.string().refine(isCountryCode)).min(1).max(ALL_COUNTRIES.length - 1),
}).strict();

export async function POST(request: Request) {
  if (!(await getAdminAccess()).isAdmin || request.headers.get("origin") !== new URL(request.url).origin ||
      !request.headers.get("content-type")?.startsWith("application/json")) return new Response(null, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  const { rows, countries } = parsed.data;
  if (new Set(rows.map(r => r.id)).size !== rows.length || new Set(countries).size !== countries.length) {
    return new Response(null, { status: 400 });
  }

  if (!client) return new Response(null, { status: 503 });
  const products = (await getDb()).collection("products");
  // Apenas rascunhos sem configuração local. Uma alteração concorrente invalida o lote.
  try {
    await client.withSession(session => session.withTransaction(async () => {
      let scope: string | undefined;
      for (const row of rows) {
        const filter = {
          _id: new ObjectId(row.id), updatedAt: new Date(row.revision), source: "manual", type: "Game",
          status: "inactive", regionPreset: "CUSTOM", "includedCountries.0": { $exists: false },
          "excludedCountries.0": { $exists: false }, "allowedCountries.0": { $exists: false },
          "eneba.imported": true, "eneba.commercialApproved": false, "eneba.syncEnabled": false,
          "eneba.reviewReasons": "verifyRegion", "eneba.environment": "sandbox",
          "eneba.accountRef": { $type: "string" },
        };
        const item = await products.findOne(filter, { session, projection: { eneba: 1 } });
        if (item?.eneba?.regionCodes?.length !== 1) throw new Error("Missing region");
        const identity = JSON.stringify([item.eneba.accountRef, item.eneba.regionCodes[0]]);
        if (scope && identity !== scope) throw new Error("Different regions or accounts");
        scope = identity;
        const result = await products.updateOne(filter, { $set: {
          region: "Custom", includedCountries: countries, allowedCountries: [...countries].sort(),
          updatedAt: new Date(), "eneba.reviewReasons": item.eneba.reviewReasons.filter(
            (reason: string) => !["verifyRegion", "activationCountries"].includes(reason)),
        } }, { session });
        if (!result.matchedCount) throw new Error("Stale regional review");
      }
    }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } }));
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 409 });
  }
}
