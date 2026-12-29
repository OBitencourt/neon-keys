import { z } from "zod";
import {
  REGION_KEYS,
  isCountryCode,
  validateRegion,
} from "@/src/config/regions";

const httpsUrl = z
  .string()
  .url()
  .startsWith("https://", "Use uma URL HTTPS");

export const productGenres = [
  "Action",
  "Adventure",
  "RPG",
  "Racing",
  "Simulation",
  "Sports",
  "Strategy",
  "Other",
] as const;

const countryList = z
  .array(
    z
      .string()
      .regex(/^[A-Z]{2}$/)
      .refine(isCountryCode, "Invalid country code"),
  )
  .max(260);

const euroPrice = z.number().finite().positive().max(999999.99)
  .refine((value) => Math.round(value * 100) / 100 === value, "Use no máximo duas casas decimais");

const productBase = z.object({
  name: z.string().trim().min(2).max(200),

  description: z.string().trim().max(10000),

  platform: z.string().trim().min(2).max(80),

  genre: z.enum(productGenres),

  regionPreset: z.enum(REGION_KEYS),

  includedCountries: countryList,

  salePrice: euroPrice,

  originalPrice: euroPrice.nullable(),

  image: z.union([httpsUrl, z.literal("")]),

  heroImage: z.union([httpsUrl, z.literal("")]),

  gallery: z.array(httpsUrl).max(8),

  steamAppId: z.number().int().positive().nullable(),

  excludedCountries: countryList,

  keys: z
    .array(z.string().trim().min(3).max(500))
    .max(100)
    .refine(
      (keys) => new Set(keys).size === keys.length,
      "Existem chaves duplicadas",
    ),
});

const enebaSettingsSchema = z.object({
  syncEnabled: z.boolean(),
  productId: z.string().uuid().nullable(),
});

function checkRegion(
  data: {
    regionPreset: (typeof REGION_KEYS)[number];
    includedCountries: string[];
    excludedCountries: string[];
  },
  ctx: z.RefinementCtx,
) {
  const error = validateRegion(data);

  if (error) {
    ctx.addIssue({ code: "custom", message: error, path: ["excludedCountries"] });
  }
}

export const createProductSchema = productBase
  .extend({
    eneba: enebaSettingsSchema.optional(),
  })
  .superRefine(checkRegion);

export const updateProductSchema = productBase
  .omit({ keys: true })
  .extend({ status: z.enum(["active", "inactive"]), approveCommercial: z.boolean().optional(),
    salePrice: z.union([euroPrice, z.literal(0)]) })
  .superRefine((data, ctx) => {
    const draft = data.status === "inactive" && !data.approveCommercial;
    if (!draft || data.regionPreset !== "CUSTOM" || data.includedCountries.length || data.excludedCountries.length) {
      checkRegion(data, ctx);
    }
    if (!draft && !data.salePrice) ctx.addIssue({ code: "custom", path: ["salePrice"],
      message: "Indique um preço de venda superior a zero." });
  });

export const addKeysSchema = productBase
  .pick({ keys: true })
  .refine((data) => data.keys.length > 0, "Adicione pelo menos uma chave");

export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;

export function productValidationMessage(error: z.ZodError) {
  const labels: Record<string, string> = {
    name: "Nome", platform: "Plataforma", genre: "Género", description: "Descrição",
    salePrice: "Preço de venda", originalPrice: "Preço original", gallery: "Galeria de imagens",
    image: "URL HTTPS da capa", heroImage: "URL HTTPS de destaque", steamAppId: "Steam App ID",
    regionPreset: "Região", includedCountries: "Países incluídos", excludedCountries: "Região e países de ativação",
  };
  const fields = new Set(error.issues.map(i => labels[String(i.path[0])] ?? "Dados do produto"));
  return [...fields].join(", ") + ". Verifique os valores indicados.";
}
