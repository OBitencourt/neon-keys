"use client";

import { label as pt } from "./labels";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import RegionFields, { type RegionValue } from "./regionFields";
import type { RegionKey } from "@/src/config/regions";
import { unchangedIdentity } from "@/src/utils/regionNormalizer";
import { ProductOperations } from "./productOperations";
import type { ProductRow } from "@/src/lib/admin/catalog";
import SteamImagePicker from "./steamImagePicker";

interface EditableProduct {
  id: string;
  name: string;
  description: string;
  platform: string;
  genre: string;
  regionPreset: RegionKey;
  includedCountries: string[];
  salePrice: number;
  originalPrice: number | null;
  image: string;
  heroImage: string;
  gallery: string[];
  steamAppId: number | null;
  excludedCountries: string[];
  status: string;
  publishedOnEneba: boolean;
}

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

const fieldClass =
  "w-full rounded-xl border border-white/10 bg-black px-4 py-3 text-sm text-white outline-none transition focus:border-neon-pink";

const labelClass =
  "mb-2 block text-xs font-semibold uppercase tracking-wider text-neon-gray";

export default function EditProductForm({
  product, inventory,
}: {
  product: EditableProduct;
  inventory: ProductRow;
}) {
  const router = useRouter();

  const [form, setForm] = useState({
    name: product.name,
    description: product.description,
    platform: product.platform,
    genre: product.genre,
    salePrice: String(product.salePrice),
    originalPrice: String(product.originalPrice ?? ""),
    image: product.image,
    heroImage: product.heroImage ?? "",
    gallery: product.gallery.join("\n"),
    steamAppId: String(product.steamAppId ?? ""),
    status: product.status,
  });

  const [region, setRegion] = useState<RegionValue>({
    regionPreset: product.regionPreset,
    includedCountries: product.includedCountries,
    excludedCountries: product.excludedCountries,
  });

  const [approve, setApprove] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const approved = inventory.commercialApproved && unchangedIdentity(product, { ...form, ...region });
  const confirming = inventory.imported && !approved && approve;

  function update(field: keyof typeof form, value: string) {
    if (field === "name" || field === "platform") setApprove(false);
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function deactivate() {
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/admin/products/" + product.id, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deactivate: true }),
      });
      if (!response.ok) throw new Error();
      setSuccess("Produto desativado localmente. Confirme a sincronização do stock na Eneba.");
      router.refresh();
    } catch {
      setError("Não foi possível desativar. Verifique o estado atual do produto.");
    } finally { setSaving(false); }
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (saving || product.publishedOnEneba) return;
    setSaving(true);
    setError("");
    setSuccess("");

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
      gallery: form.gallery
        .split(/\r?\n/)
        .map((url) => url.trim())
        .filter(Boolean),
      steamAppId: form.steamAppId ? Number(form.steamAppId) : null,
      status: form.status,
      ...(confirming ? { approveCommercial: true } : {}),
    };

    try {
      const response = await fetch(`/api/admin/products/${product.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const contentType = response.headers.get("content-type");

      if (!contentType?.includes("application/json")) {
        throw new Error(`Resposta inválida do servidor (HTTP ${response.status})`);
      }

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error ?? "Não foi possível guardar o produto");
      }

      setApprove(false);
      setSuccess("Produto atualizado com sucesso!");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? pt(err.message) : "Erro inesperado");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="text-neon-white">
      <div className="mx-auto max-w-4xl">
        <Link
          href="/admin/products"
          className="mb-6 inline-block text-sm text-neon-gray transition hover:text-neon-pink"
        >
          ← Voltar aos produtos
        </Link>

        <header className="mb-8">
          <p className="mb-2 text-xs font-bold uppercase tracking-widest text-neon-pink">
            Gestão de inventário
          </p>

          <h1 className="font-gabarito text-3xl font-bold sm:text-4xl">
            Editar produto
          </h1>

          <p className="mt-2 text-sm text-neon-gray">
            Atualize os dados, imagens e preços do jogo.
          </p>
        </header>

        <form
          onSubmit={handleSave}
          className="rounded-2xl bg-neon-gradient p-[1.5px]"
        >
          <div className="space-y-7 rounded-2xl bg-zinc-950 p-5 sm:p-8">
            {inventory.imported && (
              <section className="space-y-3 rounded-xl border border-amber-500/30 p-4 text-sm">
                <h2 className="font-bold">Revisão comercial · {approved ? "Aprovada" : "Pendente"}</h2>
                <p>Região Eneba · {inventory.originalRegions.map(pt).join(", ")} · {pt(inventory.commercialStatus)}</p>
                {!approved && <>
                  <ul>{inventory.reviewReasons.map(reason => <li key={reason}>{pt(reason)}</li>)}</ul>
                  <p>Para guardar um rascunho incompleto, escolha Inativo e deixe a confirmação desmarcada.</p>
                  <label className="flex items-start gap-2">
                    <input type="checkbox" checked={approve} onChange={event => setApprove(event.target.checked)} />
                    Verifiquei a associação, a edição e as restrições de ativação desta chave. Aprovar os dados comerciais.
                  </label>
                </>}
                {!inventory.canActivate && <p>Ativação indisponível. Verifique a conta e as referências comerciais. Os testes ficam inativos.</p>}
                {inventory.canActivate && !inventory.stock && <p>Se estiver ativo, o produto aparece na loja como esgotado até à reposição.</p>}
              </section>
            )}
            {product.publishedOnEneba && product.status === "active" && (
              <button type="button" className="rounded-xl border border-amber-500 p-3" disabled={saving} onClick={deactivate}>
                Desativar produto e colocar o stock a zero na fila
              </button>
            )}
            {product.publishedOnEneba && (
              <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-300">
                Produto publicado na Eneba. Apenas é possível desativá-lo nesta página.
              </p>
            )}

            <section className="space-y-4">
              <h2 className="font-gabarito text-xl font-semibold">
                Informações do jogo
              </h2>

              <div>
                <label className={labelClass}>Nome do jogo</label>
                <input
                  required
                  className={fieldClass}
                  value={form.name}
                  onChange={(e) => update("name", e.target.value)}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelClass}>Plataforma</label>
                  <input
                    required
                    className={fieldClass}
                    value={form.platform}
                    onChange={(e) => update("platform", e.target.value)}
                  />
                </div>

                <div>
                  <label className={labelClass}>Género</label>
                  <select
                    className={fieldClass}
                    value={form.genre}
                    onChange={(e) => update("genre", e.target.value)}
                  >
                    {genres.map((genre) => (
                      <option value={genre} key={genre}>{pt(genre)}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className={labelClass}>Steam App ID</label>
                  <p className="mb-2 text-xs text-neon-gray">
                    Verifique o jogo e a edição na Steam antes de escolher imagens ou introduzir uma descrição.
                  </p>
                  <input
                    type="number"
                    min="1"
                    className={fieldClass}
                    value={form.steamAppId}
                    onChange={(e) => update("steamAppId", e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label className={labelClass}>Descrição</label>
                <textarea
                  rows={5}
                  className={fieldClass}
                  value={form.description}
                  onChange={(e) => update("description", e.target.value)}
                />
              </div>
            </section>

            <section className="space-y-4 border-t border-white/10 pt-6">
              <h2 className="font-gabarito text-xl font-semibold">Preços</h2>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelClass}>Preço de venda (€)</label>
                  <input
                    required
                    type="number"
                    min={inventory.imported && form.status === "inactive" && !approve ? "0" : "0.01"}
                    step="0.01"
                    className={fieldClass}
                    value={form.salePrice}
                    onChange={(e) => update("salePrice", e.target.value)}
                  />
                </div>

                <div>
                  <label className={labelClass}>Preço original (€)</label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    className={fieldClass}
                    value={form.originalPrice}
                    onChange={(e) => update("originalPrice", e.target.value)}
                  />
                </div>
              </div>
            </section>

            <section className="space-y-4 border-t border-white/10 pt-6">
              <h2 className="font-gabarito text-xl font-semibold">Imagens</h2>

              <SteamImagePicker
                steamAppId={form.steamAppId}
                image={form.image}
                heroImage={form.heroImage}
                gallery={form.gallery
                  .split(/\r?\n/)
                  .map((url) => url.trim())
                  .filter(Boolean)}
                onChange={(value) => {
                  setForm((prev) => ({
                    ...prev,
                    image: value.image,
                    heroImage: value.heroImage,
                    gallery: value.gallery.join("\n"),
                  }));
                }}
              />

              <div>
                <label className={labelClass}>URL da capa</label>
                <input
                  className={fieldClass}
                  value={form.image}
                  onChange={(e) => update("image", e.target.value)}
                />
              </div>

              <div>
                <label className={labelClass}>URL da imagem de destaque</label>

                <input
                  type="url"
                  className={fieldClass}
                  value={form.heroImage}
                  onChange={(e) => update("heroImage", e.target.value)}
                />
              </div>

              <div>
                <label className={labelClass}>
                  URLs da galeria (um por linha)
                </label>
                <textarea
                  rows={5}
                  className={fieldClass}
                  value={form.gallery}
                  onChange={(e) => update("gallery", e.target.value)}
                />
              </div>

              {form.image.startsWith("https://") && (
                <div className="w-32 overflow-hidden rounded-xl border border-white/10">
                  {/* Preview de URL externa fornecida pelo admin */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={form.image}
                    alt="Capa do jogo"
                    className="aspect-[2/3] w-full object-cover"
                  />
                </div>
              )}
            </section>

            <section className="space-y-4 border-t border-white/10 pt-6">
              <h2 className="font-gabarito text-xl font-semibold">
                Disponibilidade
              </h2>

              <RegionFields
                value={region}
                onChange={value => { setApprove(false); setRegion(value); }}
                inputClass={fieldClass}
                labelClass={labelClass}
              />

              <div>
                <label className={labelClass}>Estado do produto</label>
                <select
                  className={fieldClass}
                  value={form.status}
                  onChange={(e) => update("status", e.target.value)}
                >
                  <option disabled={inventory.imported && (!inventory.canActivate || (!approved && !confirming))} value="active">Ativo</option>
                  <option value="inactive">Inativo</option>
                </select>
              </div>
            </section>

            {error && (
              <p
                role="alert"
                className="rounded-xl bg-red-500/10 p-4 text-sm text-red-300"
              >
                {error}
              </p>
            )}

            {success && (
              <p
                role="status"
                className="rounded-xl bg-neon-green/10 p-4 text-sm text-neon-green"
              >
                {success}
              </p>
            )}

            <button
              type="submit"
              disabled={saving || product.publishedOnEneba}
              className="w-full rounded-xl bg-neon-gradient px-5 py-3.5 font-gabarito font-bold text-white transition hover:brightness-110 disabled:opacity-50"
            >
              {saving ? "A guardar alterações…" : "Guardar alterações"}
            </button>
          </div>
        </form>
        <div className="mt-6 space-y-4">
          <ProductOperations product={inventory} mode="keys" />
          {inventory.canSync && <ProductOperations product={inventory} mode="eneba" />}
        </div>
      </div>
    </section>
  );
}
