import type { RegionInput } from "@/src/config/regions";
import { ALL_COUNTRIES, validateRegion, resolveAllowedCountries } from "@/src/config/regions";
import { platformFor, regionFor } from "./catalogImport";
import type { UpdateProductInput } from "@/src/schemas/adminProducts";

type Mapping = {
  regionCodes?: string[]; drm?: string; productId?: string; auctionId?: string;
  identity?: string; accountRef?: string; environment?: string; commercialStatus?: string;
};

// A aprovação local exige confirmação humana da edição e das restrições por produto.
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
  if (validateRegion(fields) || (!expected && (fields.regionPreset === "GLOBAL" || allowed.length === ALL_COUNTRIES.length)) ||
      (expected?.regionPreset === "CUSTOM" &&
        (allowed.length !== 1 || expected.includedCountries?.[0] !== allowed[0]))) {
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

export function unchangedIdentity(product: RegionInput & { name: string; platform: string },
  fields: UpdateProductInput) {
  return product.name === fields.name && product.platform === fields.platform &&
    product.regionPreset === fields.regionPreset &&
    resolveAllowedCountries(product).join() === resolveAllowedCountries(fields).join();
}
