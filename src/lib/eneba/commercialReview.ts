export { unchangedIdentity } from "@/src/utils/regionNormalizer";
import { ALL_COUNTRIES, validateRegion, resolveAllowedCountries, storedAllowedCountries } from "@/src/config/regions";
import { platformFor, regionFor } from "./catalogImport";
import { productValidationMessage, updateProductSchema, type UpdateProductInput } from "@/src/schemas/adminProducts";
import { identity } from "../../../scripts/eneba-catalog-plan.mjs";
import { canActivateImport } from "./account";

type Mapping = {
  regionCodes?: string[]; drm?: string; productId?: string; auctionId?: string;
  identity?: string; accountRef?: string; environment?: string; commercialStatus?: string;
};

// Validação comum ao editor e à aprovação em lote.
export function commercialIssues(mapping: Mapping, fields: UpdateProductInput) {
  const issues: string[] = [];
  if (!mapping.identity || !mapping.productId || !mapping.auctionId || !mapping.accountRef ||
      !mapping.environment) issues.push("verifyAssociation");
  if (!platformFor(mapping.drm) || platformFor(fields.platform) !== platformFor(mapping.drm)) {
    issues.push("verifyDrm");
  }
  if (!fields.description.trim()) issues.push("description");
  if (!fields.image.trim()) issues.push("image");
  if (!fields.salePrice) issues.push("salePrice");
  const expected = regionFor(mapping.regionCodes ?? []);
  const allowed = resolveAllowedCountries(fields);
  const coverage = expected && new Set(resolveAllowedCountries(expected));
  if (validateRegion(fields) || (!expected && (fields.regionPreset === "GLOBAL" || allowed.length === ALL_COUNTRIES.length)) ||
      (coverage && allowed.some(code => !coverage.has(code)))) {
    issues.push("verifyRegion", "activationCountries");
  }
  if (!["ACTIVE", "INACTIVE", "DISABLED"].includes(mapping.commercialStatus ?? "")) issues.push("checkListing");
  return issues;
}

const messages: Record<string, string> = {
  description: "Preencha a descrição.",
  image: "Indique o URL HTTPS da capa.",
  salePrice: "Indique um preço de venda superior a zero.",
  verifyAssociation: "Falta a referência do produto, anúncio ou conta Eneba.",
  verifyDrm: "A plataforma não corresponde ao DRM do anúncio.",
  verifyRegion: "Confirme a região e selecione os países de ativação compatíveis.",
  activationCountries: "Verifique os países de ativação.",
  checkListing: "O estado do anúncio Eneba não permite a aprovação.",
};

export function reviewMessage(issues: string[]) {
  return issues.filter(i => i !== "activationCountries").map(i => messages[i]).join(" ");
}

export type CatalogAction = "approve" | "activate" | "deactivate";
export type ImportedGame = Partial<UpdateProductInput> & {
  type: string; updatedAt: Date; allowedCountries?: string[];
  eneba?: Mapping & { imported?: boolean; status?: string; syncEnabled?: boolean;
    commercialApproved?: boolean; declarationIntent?: string };
};

export function bulkIssue(game: ImportedGame, action: CatalogAction) {
  const link = game.eneba;
  if (game.type !== "Game" || link?.imported !== true || link.status !== "unpublished" ||
      link.syncEnabled !== false || link.declarationIntent !== undefined) {
    return "Apenas jogos importados sem sincronização ou declaração em curso.";
  }
  if (!canActivateImport(link) || /^\s*\[TEST\]/i.test(game.name ?? "")) {
    return "Produto de teste ou referências comerciais inválidas.";
  }
  if (game.status !== "active" && game.status !== "inactive") return "Estado incompatível.";
  if (action === "deactivate") return game.status === "active" ? null : "Já está inativo.";
  if (action === "activate" && game.status === "active") return "Já está ativo.";
  if (action === "activate" && link.commercialApproved !== true) return "Falta aprovação comercial.";
  if (action === "approve" && link.commercialApproved) return "Já está aprovado.";

  // Aplicar as regras do editor aos dados persistidos, sem regravar o formulário.
  const parsed = updateProductSchema.safeParse({
    ...game, originalPrice: game.originalPrice ?? null, steamAppId: game.steamAppId ?? null,
    image: game.image ?? "", description: game.description ?? "", heroImage: game.heroImage ?? "",
    gallery: game.gallery ?? [], approveCommercial: true,
  });
  if (!parsed.success) return productValidationMessage(parsed.error);
  const fields = parsed.data;
  if (!Array.isArray(link.regionCodes) || !link.regionCodes.length ||
      !link.regionCodes.every(code => typeof code === "string" && code.trim())) return "Falta a região do anúncio.";
  const issues = commercialIssues(link, fields);
  if (issues.length) return reviewMessage(issues);
  if (!Array.isArray(game.allowedCountries) || storedAllowedCountries(fields).join() !== [...game.allowedCountries].sort().join()) {
    return "Os países guardados divergem da configuração regional.";
  }
  if (action === "approve") {
    if (!regionFor(link.regionCodes ?? [])) return "Confirme a cobertura regional no editor.";
    const expected = identity({ name: fields.name, drm: { slug: link.drm }, type: { value: "GAME" },
      regions: link.regionCodes?.map(code => ({ code })) });
    if (expected !== link.identity) return "Verifique a edição e a associação original no editor.";
  }
  return null;
}
