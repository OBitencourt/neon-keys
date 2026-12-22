import { isWorldwide, type RegionInput, type RegionKey } from "@/src/config/regions";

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

export function getRegionMatch(
  neonRegion: RegionInput,
  enebaRegions: string[],
): MatchStatus {
  const codes = enebaRegions.map((code) => normalizeValue(code).replace(/[_-]/g, " "));
  if (!codes.length) return "review";
  const global = codes.some((code) => REGION_ALIASES.GLOBAL?.includes(code));
  if (isWorldwide(neonRegion)) return global && codes.length === 1 ? "match" : "review";
  if (global) return "mismatch";

  // Sem a lista de países da Eneba, mesmo um alias idêntico exige revisão.
  if (neonRegion.regionPreset === "CUSTOM" || neonRegion.includedCountries?.length) {
    return "review";
  }

  const aliases = REGION_ALIASES[neonRegion.regionPreset] ?? [];
  const european = ["EU", "EEA", "NORDICS"].includes(neonRegion.regionPreset);
  return codes.every((code) => aliases.includes(code) || (european && code === "europe"))
    ? "review"
    : "mismatch";
}
