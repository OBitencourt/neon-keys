import { ALL_COUNTRIES, isCountryCode, isWorldwide, resolveAllowedCountries, type RegionInput, type RegionKey } from "@/src/config/regions";

export type MatchStatus = "match" | "review" | "mismatch";

// Não remover símbolos de edição (por exemplo, "+" ou "++") ou alfabetos não latinos.
export function normalizeValue(value: string): string {
  return value.normalize("NFC").toLowerCase().trim().replace(/\s+/g, " ");
}

export function getPlatformMatch(
  neonPlatform: string,
  enebaDrm: string | null,
): boolean {
  if (!enebaDrm) return false;

  const platform = normalizeValue(neonPlatform).replace(/[ _-]+/g, " ");
  return Boolean(platform.trim()) && platform === normalizeValue(enebaDrm).replace(/[ _-]+/g, " ");
}

// Códigos que consideramos equivalentes
// nominalmente, sem alterações manuais de países.
const REGION_ALIASES: Partial<Record<RegionKey, readonly string[]>> = {
  GLOBAL: ["global", "worldwide"],
  EU: ["eu", "european union"],
  EEA: ["eea", "european economic area"],
  LATAM: ["latam", "latin america"],
  NORTH_AMERICA: ["north america"],
  NORDICS: ["nordics", "nordic"],
};

const countryNames = new Map([
  ["turkey", "TR"], ["uk", "GB"], ["usa", "US"], ["united states of america", "US"],
]);
const english = new Intl.DisplayNames(["en"], { type: "region" });
for (const iso of ALL_COUNTRIES) {
  const name = english.of(iso);
  if (name) countryNames.set(normalizeValue(name).replace(/[_-]+/g, " "), iso);
}

// Uma sugestão de catálogo. Não alargar uma região ambígua nem substituir restrições locais.
export function regionFor(codes: string[]): RegionInput | null {
  if (codes.length !== 1 || !codes[0]) return null;
  const code = normalizeValue(codes[0]).replace(/[ _-]+/g, " ");
  const preset = (Object.keys(REGION_ALIASES) as RegionKey[]).find(key => REGION_ALIASES[key]?.includes(code));
  if (preset) return { regionPreset: preset };
  const iso = countryNames.get(code) ?? code.toUpperCase();
  return isCountryCode(iso) ? { regionPreset: "CUSTOM", includedCountries: [iso] } : null;
}

type GameIdentity = RegionInput & { name: string; platform: string };
export function unchangedIdentity(product: GameIdentity, fields: GameIdentity) {
  return product.name === fields.name.trim() && product.platform === fields.platform.trim() &&
    product.regionPreset === fields.regionPreset &&
    resolveAllowedCountries(product).join() === resolveAllowedCountries(fields).join();
}

export function getRegionMatch(
  neonRegion: RegionInput,
  enebaRegions: string[],
): MatchStatus {
  const codes = enebaRegions.map((code) => normalizeValue(code).replace(/[_-]/g, " "));
  if (!codes.length) return "review";
  const global = codes.some((code) => REGION_ALIASES.GLOBAL?.includes(code));
  if (isWorldwide(neonRegion)) return global && codes.length === 1 ? "match" : "review";
  if (global) return "mismatch";

  const known = regionFor(codes);
  if (known && !neonRegion.excludedCountries?.length &&
      known.regionPreset === neonRegion.regionPreset &&
      resolveAllowedCountries(known).join() === resolveAllowedCountries(neonRegion).join()) return "match";

  if (neonRegion.regionPreset === "CUSTOM" || neonRegion.includedCountries?.length) {
    return "review";
  }

  const aliases = REGION_ALIASES[neonRegion.regionPreset] ?? [];
  const european = ["EU", "EEA", "NORDICS"].includes(neonRegion.regionPreset);
  return codes.every((code) => aliases.includes(code) || (european && code === "europe"))
    ? "review"
    : "mismatch";
}
