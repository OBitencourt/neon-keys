"use client";

import { label as pt } from "./labels";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import RegionFields, { emptyRegion, type RegionValue } from "./regionFields";
import { regionLabel } from "@/src/config/regions";
import { useSellerSync } from "./productOperations";
import SteamImagePicker from "./steamImagePicker";
import {
  getPlatformMatch,
  getRegionMatch,
  normalizeValue,
} from "@/src/utils/regionNormalizer";

import type { EnebaCatalogProduct } from "@/src/lib/eneba/searchCatalog";

const genres = [
  "Action",
  "Adventure",
  "RPG",
  "Racing",
  "Simulation",
  "Sports",
  "Strategy",
  "Other",
];

const emptyForm = {
  name: "",
  description: "",
  platform: "Steam",
  genre: "Action",
  salePrice: "",
  originalPrice: "",
  image: "",
  heroImage: "",
  gallery: "",
  steamAppId: "",
  keys: "",
};

const inputClass =
  "w-full rounded-xl border border-white/10 bg-zinc-950 px-4 py-3 text-sm text-neon-white outline-none transition-colors focus:border-neon-pink/70";

const labelClass =
  "mb-2 block text-xs font-semibold uppercase tracking-wider text-neon-gray";

function lines(value: string) {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function euro(value: number) {
  return new Intl.NumberFormat("pt-PT", {
    style: "currency",
    currency: "EUR",
  }).format(value);
}

export default function ProductsAdminClient() {
  const router = useRouter();

  const [form, setForm] = useState(emptyForm);
  const [region, setRegion] = useState<RegionValue>(emptyRegion);

  const { loading, setLoading, setPendingSync, setMessage, setError, syncFeedback, feedback } = useSellerSync();
  const [enebaEnabled, setEnebaEnabled] = useState(false);
  const [enebaProducts, setEnebaProducts] = useState<EnebaCatalogProduct[]>([]);
  const [enebaLoading, setEnebaLoading] = useState(false);
  const [enebaError, setEnebaError] = useState("");
  const [selectedEnebaId, setSelectedEnebaId] = useState("");

  const newKeysCount = lines(form.keys).length;

  function updateForm(field: keyof typeof emptyForm, value: string) {
    if (field === "name" || field === "platform") {
      setSelectedEnebaId("");
    }

    setForm((prev) => ({
      ...prev,
      [field]: value,
    }));
  }

  useEffect(() => {
    if (!enebaEnabled || form.name.trim().length < 2) {
      return;
    }

    const controller = new AbortController();

    const timeout = setTimeout(async () => {
      setEnebaLoading(true);
      setEnebaError("");

      try {
        const response = await fetch(
          `/api/admin/eneba/products/search?q=${encodeURIComponent(form.name.trim())}`,
          { signal: controller.signal },
        );

        if (!response.ok) {
          throw new Error("Não foi possível pesquisar o catálogo da Eneba");
        }

        const data = await response.json();

        if (!controller.signal.aborted) {
          setEnebaProducts(data.products ?? []);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setEnebaError(
            error instanceof Error ? pt(error.message) : "Falha na pesquisa",
          );
          setEnebaProducts([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setEnebaLoading(false);
        }
      }
    }, 1000);

    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [form.name, enebaEnabled]);

  async function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (loading) return;
    setPendingSync(null);
    setLoading(true);
    setMessage("");
    setError(false);

    const payload = {
      name: form.name,
      description: form.description,
      platform: form.platform,
      genre: form.genre,
      ...region,

      salePrice: Number(form.salePrice.replace(",", ".")),

      originalPrice: form.originalPrice
        ? Number(form.originalPrice.replace(",", "."))
        : null,

      image: form.image.trim(),
      heroImage: form.heroImage.trim(),
      gallery: lines(form.gallery),

      steamAppId: form.steamAppId ? Number(form.steamAppId) : null,

      eneba: {
        syncEnabled: enebaEnabled,
        productId: enebaEnabled && selectedEnebaId ? selectedEnebaId : null,
      },

      keys: lines(form.keys),
    };

    try {
      const response = await fetch("/api/admin/products", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error((result.error && pt(result.error)) ?? "Não foi possível criar o produto");
      }

      setForm(emptyForm);
      setEnebaProducts([]);
      setSelectedEnebaId("");
      setEnebaError("");
      setRegion(emptyRegion);
      setEnebaLoading(false);
      const saved = `Produto criado. ${result.keysSaved} chaves adicionadas.`;
      setMessage(saved);
      if (result.eneba?.syncEnabled) {
        setMessage(saved + await syncFeedback(result.id));
      }
      router.refresh();
    } catch (err) {
      setError(true);

      setMessage(err instanceof Error ? pt(err.message) : "Erro inesperado");

      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <section>
      <h1 className="mb-6 font-gabarito text-3xl font-bold">Novo produto</h1>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_250px]">
        <div className="min-w-0 rounded-2xl border border-white/10 bg-zinc-950 p-5 sm:p-7">
          <form onSubmit={handleCreate} className="space-y-6">
            <div>
              <h2 className="font-gabarito text-xl font-semibold text-white">
                Informações do jogo
              </h2>

              <p className="mt-1 text-xs text-neon-gray">
                Informações gerais sobre o jogo.
              </p>
            </div>

            <div>
              <label className={labelClass}>Nome do jogo *</label>

              <input
                required
                className={inputClass}
                placeholder="Elden Ring"
                value={form.name}
                onChange={(e) => updateForm("name", e.target.value)}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelClass}>Plataforma *</label>

                <input
                  required
                  className={inputClass}
                  placeholder="Steam"
                  value={form.platform}
                  onChange={(e) => updateForm("platform", e.target.value)}
                />
              </div>

              <div>
                <label className={labelClass}>Género *</label>

                <select
                  className={inputClass}
                  value={form.genre}
                  onChange={(e) => updateForm("genre", e.target.value)}
                >
                  {genres.map((genre) => (
                    <option key={genre} value={genre}>
                      {pt(genre)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className={labelClass}>Steam App ID</label>

                <input
                  type="number"
                  min="1"
                  className={inputClass}
                  placeholder="1245620"
                  value={form.steamAppId}
                  onChange={(e) =>
                    updateForm("steamAppId", e.target.value)
                  }
                />
              </div>
            </div>

            <div>
              <label className={labelClass}>Descrição</label>

              <textarea
                rows={4}
                className={inputClass}
                placeholder="Descreva o jogo…"
                value={form.description}
                onChange={(e) =>
                  updateForm("description", e.target.value)
                }
              />
            </div>

            {/* Pricing */}
            <div className="border-t border-white/10 pt-6">
              <h2 className="mb-5 font-gabarito text-xl font-semibold">
                Preços
              </h2>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelClass}>Preço de venda (€) *</label>

                  <input
                    required
                    type="number"
                    step="0.01"
                    min="0.01"
                    className={inputClass}
                    placeholder="39.99"
                    value={form.salePrice}
                    onChange={(e) =>
                      updateForm("salePrice", e.target.value)
                    }
                  />
                </div>

                <div>
                  <label className={labelClass}>Preço original (€)</label>

                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    className={inputClass}
                    placeholder="59.99"
                    value={form.originalPrice}
                    onChange={(e) =>
                      updateForm("originalPrice", e.target.value)
                    }
                  />
                </div>
              </div>
            </div>

            {/* Images */}
            <div className="border-t border-white/10 pt-6">
              <h2 className="mb-5 font-gabarito text-xl font-semibold">
                Imagens do jogo
              </h2>

              <SteamImagePicker
                steamAppId={form.steamAppId}
                image={form.image}
                heroImage={form.heroImage}
                gallery={lines(form.gallery)}
                onChange={(value) => {
                  setForm((prev) => ({
                    ...prev,
                    image: value.image,
                    heroImage: value.heroImage,
                    gallery: value.gallery.join("\n"),
                  }));
                }}
              />

              <div className="space-y-4">
                <div>
                  <label className={labelClass}>URL da capa</label>

                  <input
                    type="url"
                    className={inputClass}
                    placeholder="https://..."
                    value={form.image}
                    onChange={(e) => updateForm("image", e.target.value)}
                  />
                </div>

                <div>
                  <label className={labelClass}>URL da imagem de destaque</label>

                  <input
                    type="url"
                    className={inputClass}
                    placeholder="https://.../library_hero_2x.jpg"
                    value={form.heroImage}
                    onChange={(e) =>
                      updateForm("heroImage", e.target.value)
                    }
                  />

                  <p className="mt-2 text-xs text-neon-gray">
                    Imagem horizontal de alta resolução para o carrossel da página inicial.
                  </p>
                </div>

                <div>
                  <label className={labelClass}>URLs da galeria</label>

                  <textarea
                    rows={4}
                    className={inputClass}
                    placeholder={
                      "https://.../screenshot1.jpg\nhttps://.../screenshot2.jpg"
                    }
                    value={form.gallery}
                    onChange={(e) =>
                      updateForm("gallery", e.target.value)
                    }
                  />

                  <p className="mt-2 text-xs text-neon-gray">
                    Um URL de imagem por linha. Máximo de 8 imagens.
                  </p>
                </div>
              </div>
            </div>

            {/* Region restrictions */}
            <div className="border-t border-white/10 pt-6">
              <h2 className="mb-5 font-gabarito text-xl font-semibold">
                Restrições regionais
              </h2>

              <RegionFields
                value={region}
                onChange={(value) => {
                  setRegion(value);
                  setSelectedEnebaId("");
                }}
                inputClass={inputClass}
                labelClass={labelClass}
              />
            </div>

            {/* Eneba Integration */}
            <div className="border-t border-white/10 pt-6">
              <h2 className="mb-4 font-gabarito text-xl font-semibold">
                Integração Eneba
              </h2>

              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={enebaEnabled}
                  onChange={(e) => {
                    setEnebaEnabled(e.target.checked);
                    setSelectedEnebaId("");
                    setEnebaProducts([]);
                    setEnebaError("");
                  }}
                  className="accent-pink-500"
                />

                <span className="text-sm text-neon-white">
                  Preparar um anúncio desativado na Eneba Sandbox
                </span>
              </label>

              <p className="mt-2 text-xs text-neon-gray">
                A criação requer autorização na Sandbox. Pode guardar sem correspondência.
              </p>

              {enebaEnabled && (
                <div className="mt-5 space-y-3 rounded-xl border border-white/10 bg-black p-4">
                  <h3 className="text-sm font-semibold text-white">
                    Correspondência no catálogo da Eneba
                  </h3>

                  {enebaLoading && (
                    <p className="text-xs text-neon-gray">
                      A pesquisar no catálogo da Eneba…
                    </p>
                  )}

                  {enebaError && (
                    <p className="text-xs text-red-400">{enebaError}</p>
                  )}

                  {!enebaLoading &&
                    !enebaError &&
                    enebaProducts.length === 0 && (
                      <p className="text-xs text-neon-gray">
                        Nenhum produto encontrado.
                      </p>
                    )}

                  {enebaProducts.map((product) => {
                    const nameMatches =
                      normalizeValue(form.name) ===
                      normalizeValue(product.name);

                    const platformMatches = getPlatformMatch(
                      form.platform,
                      product.drm?.slug ?? null,
                    );

                    const productTypeMatches =
                      normalizeValue(product.type?.value ?? "") ===
                      "game";

                    const productRegions = product.regions.map(
                      (item) => item.code,
                    );

                    const regionStatus = getRegionMatch(
                      region,
                      productRegions,
                    );

                    // Podemos selecionar um candidato que exige revisão,
                    // mas isso ainda NÃO autoriza a publicação na Eneba.
                    const selectable =
                      product.isSellable && nameMatches &&
                      platformMatches &&
                      productTypeMatches &&
                      regionStatus !== "mismatch";

                    return (
                      <label
                        key={product.id}
                        className={`flex gap-3 rounded-lg border p-3 ${
                          selectable
                            ? "cursor-pointer border-white/10 hover:border-neon-pink/40"
                            : "cursor-not-allowed border-amber-500/20 opacity-65"
                        }`}
                      >
                        <input
                          type="radio"
                          name="enebaProduct"
                          disabled={!selectable}
                          checked={selectedEnebaId === product.id}
                          onChange={() => setSelectedEnebaId(product.id)}
                          className="accent-pink-500"
                        />

                        <div>
                          <p className="text-sm font-semibold text-white">
                            {product.name}
                          </p>

                          <p className="mt-1 text-xs text-neon-gray">
                            DRM: {product.drm?.slug ?? "Desconhecido"}
                            {" · "}
                            Região {productRegions.join(", ") || "Desconhecido"}
                            {!product.isSellable && " · Indisponível para venda"}
                          </p>

                          <div className="mt-3 space-y-1 text-xs">
                            <p
                              className={
                                platformMatches
                                  ? "text-neon-green"
                                  : "text-red-400"
                              }
                            >
                              Plataforma{" "}
                              {platformMatches ? "Compatível" : "Incompatível"}
                            </p>

                            <p
                              className={
                                productTypeMatches
                                  ? "text-neon-green"
                                  : "text-red-400"
                              }
                            >
                              Tipo de produto{" "}
                              {productTypeMatches
                                ? "Compatível"
                                : `Incompatível (${pt(product.type?.value ?? "Desconhecido")})`}
                            </p>

                            <p
                              className={
                                regionStatus === "match"
                                  ? "text-neon-green"
                                  : regionStatus === "review"
                                    ? "text-amber-400"
                                    : "text-red-400"
                              }
                            >
                              Região{" "}
                              {regionStatus === "match"
                                ? "Compatível"
                                : regionStatus === "review"
                                  ? "Requer revisão"
                                  : "Incompatível"}
                            </p>

                            {regionStatus === "review" && (
                              <p className="text-amber-400">
                                Os nomes das regiões são semelhantes. Verifique as restrições de ativação por país antes de publicar.
                              </p>
                            )}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Keys */}
            <div className="border-t border-white/10 pt-6">
              <div className="mb-5 flex items-center justify-between gap-2">
                <h2 className="font-gabarito text-xl font-semibold">
                  Chaves de ativação
                </h2>

                <span className="rounded-lg bg-neon-green/10 px-3 py-1 text-xs font-semibold text-neon-green">
                  {newKeysCount} chaves
                </span>
              </div>

              <textarea
                rows={6}
                className={`${inputClass} font-mono`}
                placeholder={"XXXXX-XXXXX-XXXXX\nYYYYY-YYYYY-YYYYY"}
                value={form.keys}
                onChange={(e) => updateForm("keys", e.target.value)}
              />

              <p className="mt-2 text-xs leading-relaxed text-neon-gray">
                Introduza uma chave de ativação por linha. As chaves são encriptadas antes de serem guardadas. Sem chaves, o produto ficará inativo.
              </p>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-neon-gradient px-5 py-3.5 font-gabarito font-bold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? "A guardar…" : "Criar produto"}
            </button>
          </form>
          {feedback}
        </div>
        <aside className="xl:sticky xl:top-6 xl:self-start">
          <div className="rounded-2xl bg-neon-gradient p-px">
            <div className="rounded-2xl bg-zinc-950 p-4">
              <h3 className="mb-4 font-gabarito text-lg font-semibold">
                Pré-visualização
              </h3>

              <div className="mx-auto max-w-[180px]">
                <div className="aspect-[2/3] overflow-hidden rounded-xl border border-white/10 bg-black">
                  {form.image.startsWith("https://") ? (
                    // Pré-visualização externa sem proxy de imagens.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={form.image}
                      src={form.image}
                      alt="Pré-visualização da capa"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center p-4 text-center text-xs text-neon-gray">
                      Pré-visualização da capa
                    </div>
                  )}
                </div>

                <h4 className="mt-3 line-clamp-2 text-sm font-semibold text-white">
                  {form.name || "Título do jogo"}
                </h4>

                <p className="mt-1 text-xs text-neon-gray">
                  {form.platform} • {pt(regionLabel(region))}
                </p>

                <p className="mt-2 font-gabarito text-xl font-bold text-neon-green">
                  {Number(form.salePrice) > 0
                    ? euro(Number(form.salePrice))
                    : "€0.00"}
                </p>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}
