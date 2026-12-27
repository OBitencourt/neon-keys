import { createHash } from "node:crypto";
import { planCatalog } from "../../../scripts/eneba-catalog-plan.mjs";
import { isCountryCode, regionLabel, storedAllowedCountries, type RegionInput } from "@/src/config/regions";

export type Scope = { environment: "sandbox" | "production"; accountRef: string };
export type Listing = Scope & {
  id: string;
  product: {
    id: string; name: string; slug: string; isSellable: boolean;
    drm: { slug: string } | null; type: { value: string } | null; regions: { code: string }[];
  };
  price: { currency: string; amount: number };
  status: string; enabled: boolean; blocked: boolean | null; hidden: boolean | null;
  onHand: number; onHold: number; unitsSold: number; declaredStock: number | null;
};

export type Destination = {
  _id?: unknown; updatedAt?: Date;
  name: string; platform: string; salePrice: number;
  eneba?: Partial<Scope> & {
    productId?: string; auctionId?: string; identity?: string; slug?: string; regionCodes?: string[];
    referenceCents?: number; commercialStatus?: string; imported?: boolean;
  };
};

const platforms = new Map([
  ["steam", "Steam"], ["uplay", "Ubisoft Connect"], ["ubisoft connect", "Ubisoft Connect"],
  ["xbox", "Xbox"], ["riot games", "Riot Games"], ["giants software", "GIANTS Software"],
  ["gog", "GOG"], ["windows store", "Windows Store"],
]);
const countries = new Map([
  ["brazil", "BR"], ["turkey", "TR"], ["poland", "PL"], ["united kingdom", "GB"],
  ["united states", "US"], ["argentina", "AR"],
]);

function normalized(value?: string) {
  return value?.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ") ?? "";
}

export function platformFor(drm?: string) {
  return platforms.get(normalized(drm).replace(/[_-]/g, " ")) ?? null;
}

export function regionFor(codes: string[]): RegionInput | null {
  if (codes.length !== 1) return null;
  const code = normalized(codes[0]).replace(/[ _-]+/g, " ");
  if (code === "global" || code === "worldwide") return { regionPreset: "GLOBAL" };
  const iso = countries.get(code) ?? [...countries.values()].find(c => c === code.toUpperCase());
  if (iso && isCountryCode(iso)) return { regionPreset: "CUSTOM", includedCountries: [iso] };
  // Europe, LATAM e ROW não provam cobertura de países.
  return null;
}

export function buildPlan(rows: Listing[], destination: Destination[], scope: Scope) {
  if (!scope.accountRef || !["sandbox", "production"].includes(scope.environment)) {
    throw new Error("Missing seller scope");
  }
  if (rows.some((r) => r.environment !== scope.environment || r.accountRef !== scope.accountRef)) {
    throw new Error("Unverified seller");
  }
  const inScope = (p: Destination) => p.eneba?.environment === scope.environment &&
    p.eneba.accountRef === scope.accountRef;
  const links = destination.filter(inScope).map((p) => p.eneba!);
  const plans = planCatalog(rows, links, scope.environment);
  return rows.map((row, i) => {
    const plan = plans[i];
    const { candidate, reference, observed } = plan;
    const reasons: string[] = [...plan.reasons];
    const platform = platformFor(candidate.drm);
    const region = regionFor(candidate.regions ?? []);
    const current = destination.find((p) => inScope(p) && p.eneba?.auctionId === row.id);
    let action: string = plan.action;

    // Nunca vincular por nome. Mesmo títulos iguais podem ter edições distintas.
    const collision = destination.some((p) => {
      if (p === current) return false;
      if (p.eneba?.auctionId === row.id || p.eneba?.productId === row.product?.id) return true;
      // Uma variante regional já importada da mesma conta tem identidade própria.
      const codes = p.eneba?.regionCodes;
      const previousRegion = codes && regionFor(codes);
      if (inScope(p) && p.eneba?.imported && previousRegion && region &&
          (previousRegion.regionPreset !== region.regionPreset ||
           previousRegion.includedCountries?.[0] !== region.includedCountries?.[0])) return false;
      return normalized(p.name) === normalized(candidate.name) &&
        (!platform || !platformFor(p.platform) || platformFor(p.platform) === platform);
    });
    if (collision) reasons.push("existingCandidate");
    if (!region) reasons.push("verifyRegion");
    if (!platform) reasons.push("verifyDrm");
    if (row.product?.isSellable !== true) reasons.push("notSellable");
    if (!row.product?.slug?.trim()) reasons.push("missingSlug");
    if (row.blocked !== false || row.hidden !== false || row.enabled !== true) reasons.push("verifyVisibility");
    if (scope.environment === "production" && row.price?.amount > 99_999_999) reasons.push("checkPrice");
    if (current && !current.eneba?.imported) reasons.push("manualLink");
    if (action !== "duplicate" && action !== "incompatible" &&
        reasons.some((reason) => !["onHold", "declaredStock"].includes(reason))) action = "review";
    if (action === "unchanged" && (current?.eneba?.referenceCents !== row.price.amount ||
        current?.eneba?.commercialStatus !== row.status)) action = "updateMetadata";

    // Uma região desconhecida admite recolha de metadados. Uma identidade incerta não.
    const reviewDraft = action === "review" && !current && !!platform &&
      row.blocked === false && row.hidden === false &&
      ["ACTIVE", "INACTIVE", "DISABLED"].includes(row.status) &&
      reasons.every(r => ["verifyRegion", "checkListing", "verifyVisibility", "onHold"].includes(r));
    if (action === "review" && current?.eneba?.imported && plan.action === "unchanged" &&
        current.eneba.referenceCents === row.price?.amount && current.eneba.commercialStatus === row.status &&
        reasons.every(r => ["verifyRegion", "checkListing", "verifyVisibility", "onHold"].includes(r))) {
      action = "unchanged";
    }
    const canImport = reviewDraft || action === "createDraft" || action === "updateMetadata";
    return {
      action, reasons, canImport, reviewDraft, linked: Boolean(current), platform, region,
      name: String(candidate.name ?? ""), drm: String(candidate.drm ?? ""),
      regions: (candidate.regions ?? []) as string[], type: String(candidate.type ?? ""),
      auctionId: row.id, productId: row.product?.id, referencePrice: row.price?.amount,
      localPrice: current?.salePrice ?? null, commercialStatus: row.status,
      observed, missing: plan.manual as string[],
      reference: { ...reference, ...scope },
    };
  });
}

export type ImportRow = ReturnType<typeof buildPlan>[number];

export function draftFor(row: ImportRow) {
  if (!row.platform || (row.action !== "createDraft" && !row.reviewDraft)) throw new Error("Review required");
  const region = row.region ?? { regionPreset: "CUSTOM" as const, includedCountries: [] };
  const { environment, accountRef, productId } = row.reference;
  if (environment === "production" && (!Number.isSafeInteger(row.referencePrice) ||
      row.referencePrice < 1 || row.referencePrice > 99_999_999 || row.reasons.includes("checkPrice"))) {
    throw new Error("Invalid seller price");
  }
  const suffix = createHash("sha256").update(JSON.stringify([environment, accountRef, productId])).digest("hex");
  return {
    slug: "eneba-" + suffix, name: row.name, platform: row.platform,
    source: "manual", type: "Game", status: "inactive",
    salePrice: environment === "production" ? row.referencePrice / 100 : 0,
    region: row.region ? regionLabel(region) : "Pending", ...region,
    allowedCountries: storedAllowedCountries(region),
    eneba: {
      ...row.reference, syncEnabled: false, status: "unpublished", imported: true,
      referenceCents: row.referencePrice, commercialStatus: row.commercialStatus,
      drm: row.drm, regionCodes: row.regions,
      commercialApproved: false,
      reviewReasons: [
        ...(!row.region ? ["verifyRegion", "activationCountries"] : []),
        ...(row.reasons.includes("checkListing") ? ["checkListing"] : []),
        "edition", "missingContent", "verifyAssociation",
      ],
    },
  };
}

export interface CatalogStore {
  list(): Promise<Destination[]>;
  create(draft: ReturnType<typeof draftFor>): Promise<void>;
  update(previous: Destination, metadata: { slug: string; referenceCents: number; commercialStatus: string }): Promise<void>;
}

// Identificadores da seleção são a única entrada do operador. Recalcular
// sempre contra todo o lote e o destino antes de executar qualquer alteração.
export async function importCatalog(rows: Listing[], scope: Scope, store: CatalogStore,
  selection?: string[], dryRun = true) {
  const destination = await store.list();
  const plan = buildPlan(rows, destination, scope);
  if (dryRun) return { plan, completed: 0, failed: [] as string[] };

  const ids = new Set(selection);
  const selected = plan.filter((p) => ids.has(p.auctionId));
  if (!ids.size || ids.size !== selection?.length || selected.length !== ids.size ||
      selected.some((p) => !p.canImport && p.action !== "unchanged")) {
    throw new Error("Invalid selection");
  }

  let completed = 0;
  const failed: string[] = [];
  for (const row of selected) {
    if (row.action === "unchanged") continue;
    try {
      if (row.action === "createDraft" || row.reviewDraft) await store.create(draftFor(row));
      else {
        const previous = destination.find((p) => p.eneba?.auctionId === row.auctionId &&
          p.eneba?.accountRef === scope.accountRef && p.eneba?.environment === scope.environment);
        if (!previous) throw new Error("Missing association");
        await store.update(previous, {
          slug: row.reference.slug, referenceCents: row.referencePrice, commercialStatus: row.commercialStatus,
        });
      }
      completed++;
    } catch {
      failed.push(row.auctionId);
    }
  }
  return { plan, completed, failed };
}
