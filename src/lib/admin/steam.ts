import "server-only";
import { z } from "zod";

export type Game = {
  name: string; type: string; platform: string; steamAppId?: number | null;
  image?: string; heroImage?: string; gallery?: string[]; description?: string;
  eneba?: { drm?: string; imported?: boolean; regionCodes?: string[] };
};
type Candidate = { id: number; name: string };
const id = z.number().int().positive().max(4294967295);
const searchSchema = z.object({
  total: z.number().int().nonnegative(),
  items: z.array(z.object({ id, name: z.string().min(1), type: z.string() })),
});
const detailsSchema = z.object({
  steam_appid: id, type: z.string(), name: z.string(), short_description: z.string().optional(),
  screenshots: z.array(z.object({ path_full: z.string() })).optional(),
});

// Cache transitória por processo. Partilhar pedidos em curso e remover falhas.
function cache<T>(lookup: (key: string) => Promise<T>) {
  const values = new Map<string, { until: number; promise: Promise<T> }>();
  return (key: string) => {
    const current = values.get(key);
    if (current && current.until > Date.now()) return current.promise;
    if (values.size >= 256) values.delete(values.keys().next().value!);
    const promise = lookup(key).catch(error => {
      values.delete(key);
      throw error;
    });
    values.set(key, { until: Date.now() + 15 * 60_000, promise });
    return promise;
  };
}

const request = { cache: "no-store", redirect: "error" } as const;

async function json(url: string) {
  const res = await fetch(url, { ...request, signal: AbortSignal.timeout(7000) });
  if (!res.ok) throw new Error("Steam unavailable");
  return res.json();
}

// Endpoints públicos da loja sem contrato Steamworks. Recusar dados inesperados.
const search = cache(async term => searchSchema.parse(await json(
  "https://store.steampowered.com/api/storesearch/?l=english&cc=PT&term=" + encodeURIComponent(term),
)));
const details = cache(async key => {
  const data = (await json("https://store.steampowered.com/api/appdetails?l=english&appids=" + key))?.[key];
  if (!data?.success) throw new Error("Missing Steam details");
  const parsed = detailsSchema.parse(data.data);
  if (String(parsed.steam_appid) !== key) throw new Error("Wrong Steam application");
  return parsed;
});

export function normalizedTitle(name: string) {
  return name.normalize("NFC").toLowerCase().replace(/[™®©]/g, "")
    .replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
}

export function searchTitle(game: Game) {
  const name = normalizedTitle(game.name);
  if (!game.eneba?.imported) return name;
  // Só retirar o sufixo comercial reconhecido. Preservar edição, ano, números e sinais.
  return name.replace(/\s+(?:\(pc\)\s+)?(?:steam|uplay|ubisoft connect|xbox|gog|windows store|riot games|giants software)\s+key(?:\s+\(pc\))?(?:\s+(?:global|latam|europe|row|brazil|turkey|poland|united kingdom|united states|argentina))?$/, "");
}

export function automaticMatch(game: Game, candidates: Candidate[], complete: boolean) {
  if (!complete || game.type.toLowerCase() !== "game" || game.platform.toLowerCase() !== "steam" ||
      (game.eneba?.drm && game.eneba.drm.toLowerCase() !== "steam")) return;
  const exact = candidates.filter(c => normalizedTitle(c.name) === searchTitle(game));
  return exact.length === 1 ? exact[0].id : undefined;
}

export function screenshotFor(url: string, appId: number) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.port &&
      parsed.hostname.endsWith(".steamstatic.com") &&
      ["/steam/apps/", "/store_item_assets/steam/apps/"].some(prefix =>
        parsed.pathname.startsWith(prefix + appId + "/")) && /\.(jpg|jpeg|png|webp)$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

const available = cache(async url => {
  const res = await fetch(url, { ...request, method: "HEAD", signal: AbortSignal.timeout(5000) });
  if (res.status === 404) return false;
  if (!res.ok) throw new Error("Steam asset unavailable");
  return /^image\/(jpeg|png|webp)\b/i.test(res.headers.get("content-type") ?? "");
});

// Alguns jogos utilizam uma pasta diferente por imagem. Nunca aceitar URLs externas do manifesto.
const libraryAssets = cache(async key => {
  const input = { ids: [{ appid: Number(key) }], context: { language: "english", country_code: "PT" },
    data_request: { include_assets: true } };
  const data = await json("https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=" +
    encodeURIComponent(JSON.stringify(input)));
  const [item] = z.array(z.object({ id: z.literal(Number(key)), assets: z.record(z.string(), z.unknown()) }))
    .length(1).parse(data?.response?.store_items);
  return item.assets;
});

async function artwork(appId: number, kind: "Cover" | "Hero") {
  const file = kind === "Cover" ? "library_600x900" : "library_hero";
  const base = "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/" + appId + "/";
  const results = [];
  for (const suffix of ["_2x", ""]) {
    const url = base + file + suffix + ".jpg";
    if (await available(url).catch(() => false)) results.push({ url, label: kind + (suffix ? " 2x" : "") });
  }
  if (!results.length) {
    const assets = await libraryAssets(String(appId)).catch(() => null);
    const field = kind === "Cover" ? "library_capsule" : "library_hero";
    for (const suffix of ["_2x", ""]) {
      const path = assets?.[field + suffix];
      if (typeof path !== "string") continue;
      const versioned = /^[a-f0-9]{40}\//i.test(path) &&
        [file, field].some(name => path.slice(41) === name + suffix + ".jpg");
      const portrait = kind === "Cover" && !suffix && path === "portrait.png";
      if (!versioned && !portrait) continue;
      const url = base + path;
      if (await available(url).catch(() => false)) results.push({ url, label: kind + (suffix ? " 2x" : "") });
    }
  }
  return results;
}

export async function steamImages(appId: number, strict = false) {
  const app = await details(String(appId)).catch(error => {
    if (strict) throw error;
    return null;
  });
  const [covers, heroes] = await Promise.all([artwork(appId, "Cover"), artwork(appId, "Hero")]);
  const screenshots: string[] = [];
  for (const shot of app?.screenshots?.slice(0, 16) ?? []) {
    if (screenshotFor(shot.path_full, appId) && !screenshots.includes(shot.path_full)) screenshots.push(shot.path_full);
    if (screenshots.length === 8) break;
  }
  // Limitar a duas sondas em paralelo por produto. A seleção manual usa a pré-visualização do navegador.
  const verified = [];
  if (strict) {
    for (let i = 0; i < screenshots.length; i += 2) {
      const pair = screenshots.slice(i, i + 2);
      const ok = await Promise.all(pair.map(url => available(url).catch(() => false)));
      verified.push(...pair.filter((_, n) => ok[n]));
    }
  }
  return { appId, name: app?.name, covers, heroes, screenshots: strict ? verified : screenshots };
}

export type Additions = Partial<Pick<Game, "steamAppId" | "image" | "heroImage" | "gallery" | "description">>;
export function fillMissing(game: Game, images: Awaited<ReturnType<typeof steamImages>>, description?: string) {
  if (game.steamAppId && game.steamAppId !== images.appId) throw new Error("Different Steam ID");
  const add: Additions = {};
  if (!game.steamAppId) add.steamAppId = images.appId;
  if (!game.image && images.covers.length) add.image = images.covers[0].url;
  if (!game.heroImage && images.heroes.length) add.heroImage = images.heroes[0].url;
  if (!game.gallery?.length && images.screenshots.length) add.gallery = images.screenshots.slice(0, 8);
  if (!game.description && description?.trim() && description.length <= 10000 && !/[<>]/.test(description)) {
    add.description = description.trim();
  }
  return add;
}

export async function previewContent(game: Game, chosen?: number) {
  const title = searchTitle(game);
  if (game.type.toLowerCase() !== "game" || title.length < 2) throw new Error("Game required");
  let candidates: Candidate[];
  let complete = true;
  if (game.steamAppId) {
    const app = await details(String(game.steamAppId));
    candidates = [{ id: app.steam_appid, name: app.name }];
  } else {
    const result = await search(title);
    candidates = result.items.filter(item => item.type === "app").slice(0, 10)
      .map(({ id, name }) => ({ id, name }));
    complete = result.total === result.items.length && result.items.length <= 10;
  }
  const automatic = automaticMatch(game, candidates, complete);
  const selected = chosen ?? automatic;
  const additions: Additions = {};
  if (!selected) return { candidates, additions, automatic: false };
  const entry = candidates.find(c => c.id === selected);
  if (!entry) throw new Error("Select a proposed candidate");
  const app = await details(String(selected));
  if (app.type !== "game" || normalizedTitle(app.name) !== normalizedTitle(entry.name)) {
    throw new Error("Invalid Steam game");
  }
  const images = await steamImages(selected, true);
  return { candidates, selected, automatic: automatic === selected,
    additions: fillMissing(game, images, app.short_description) };
}
