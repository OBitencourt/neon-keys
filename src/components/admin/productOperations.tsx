"use client";

import { label as pt } from "./labels";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { ProductRow } from "@/src/lib/admin/catalog";
import type { EnebaCatalogProduct } from "@/src/lib/eneba/searchCatalog";

type SyncOptions = { productId?: string; confirmRegion?: boolean; review?: string };
type SyncResult = {
  status: string;
  reason?: string;
  review?: string;
  details?: string;
  catalogId?: string;
  candidates?: EnebaCatalogProduct[];
};


export function useSellerSync() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);

  const [pendingSync, setPendingSync] = useState<(SyncResult & { id: string }) | null>(null);

  async function syncFeedback(id: string, options: SyncOptions = {}) {
    setPendingSync(null);
    try {
      for (let attempt = 0; ; attempt++) {
        const response = await fetch(`/api/admin/products/${id}/eneba/sync`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(attempt ? { checkOnly: true } : options),
        });
        if (!response.ok) return " Eneba · Falha na verificação. Tente novamente mais tarde.";
        const result: SyncResult = await response.json();
        if (result.status === "creating" && attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          continue;
        }
        if (result.review || result.candidates?.length) setPendingSync({ ...result, id });
        return ` Eneba · ${pt(result.reason ?? result.status)}`;
      }
    } catch {
      return " Eneba · Falha na verificação. Tente novamente mais tarde.";
    }
  }

  async function handleSyncExistingProduct(id: string, options?: SyncOptions) {
    if (loading) return;
    setLoading(true);
    setError(false);
    setMessage("A verificar a Eneba Sandbox…");
    setMessage(await syncFeedback(id, options));
    router.refresh();
    setLoading(false);
  }


  const feedback = (
    <>
      {/* Feedback */}
      {message && (
        <div
          role="status"
          className={`mt-5 rounded-xl border px-4 py-3 text-sm ${
            error
              ? "border-red-500/30 bg-red-500/10 text-red-300"
              : "border-neon-green/30 bg-neon-green/10 text-neon-green"
          }`}
        >
          {message}
        </div>
      )}

      {pendingSync && (
        <div className="mt-4 space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
          <h3 className="text-sm font-semibold text-amber-400">
            Eneba Sandbox · {pt(pendingSync.reason ?? pendingSync.status)}
          </h3>
          {pendingSync.candidates?.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              disabled={loading}
              onClick={() => handleSyncExistingProduct(pendingSync.id, { productId: candidate.id })}
              className="block text-left text-xs text-white hover:underline"
            >
              {candidate.name} · {candidate.drm?.slug} · {candidate.regions.map((r) => r.code).join(", ")} · {candidate.slug}
            </button>
          ))}
          {pendingSync.review && (
            <>
              <p className="text-xs leading-relaxed text-neon-gray">
                {pendingSync.details?.replace(" · included ", " · incluídos ").replace(" · excluded ", " · excluídos ").replace(" · Eneba unknown", " · Eneba desconhecido")}. Confirme apenas após verificar a ativação em todos os países abrangidos pelo anúncio.
              </p>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleSyncExistingProduct(pendingSync.id, {
                  productId: pendingSync.catalogId, review: pendingSync.review, confirmRegion: true,
                })}
                className="w-full rounded-xl border border-neon-pink/40 bg-neon-pink/10 px-4 py-3 text-sm font-semibold text-white transition hover:bg-neon-pink/20 disabled:opacity-50"
              >
                Confirmar compatibilidade e pedir anúncio de teste desativado
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
  return { loading, setLoading, setPendingSync, setMessage, setError, syncFeedback, handleSyncExistingProduct, feedback };
}

export function ProductOperations({ product, mode }: { product: ProductRow; mode: "keys" | "eneba" }) {
  const [restockKeys, setRestockKeys] = useState("");
  const router = useRouter();
  const { loading, setLoading, setMessage, setError, syncFeedback, handleSyncExistingProduct, feedback } = useSellerSync();
  const keys = restockKeys.split(/\r?\n/).map(line => line.trim()).filter(Boolean);

  async function handleRestock(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (!product.id || loading) return;

    setLoading(true);
    setMessage("");
    setError(false);

    try {
      const response = await fetch(
        `/api/admin/products/${product.id}/keys`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            keys: keys,
          }),
        },
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error("Não foi possível adicionar as chaves. Verifique se há entradas inválidas ou duplicadas.");
      }

      setRestockKeys("");
      const enebaFeedback = product.canSync && product.enebaStatus === "pending" && product.status === "active"
        ? await syncFeedback(product.id)
        : "";

      setMessage(result.added + " chaves adicionadas. Estado de ativação preservado." + enebaFeedback);

      // Atualizar os produtos do painel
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
    <div className="rounded-2xl border border-white/10 bg-zinc-950 p-5">
      <h2 className="font-gabarito text-xl font-bold">{mode === "keys" ? "Adicionar chaves" : "Eneba Sandbox"} · {product.name}</h2>
      <p className="my-3 text-sm text-neon-gray">{product.platform} · {pt(product.region)} · {product.stock} disponíveis localmente</p>
      {mode === "keys" ? (
        <form onSubmit={handleRestock} className="space-y-3">
          <label className="block text-sm">Novas chaves de ativação · {keys.length}/100
            <textarea required value={restockKeys} onChange={e => setRestockKeys(e.target.value)}
              placeholder="Uma chave por linha" autoComplete="off" spellCheck={false} rows={4}
              className="mt-2 block w-full rounded-xl border border-white/10 bg-black p-3 font-mono" />
          </label>
          <button disabled={loading || !keys.length || keys.length > 100} className="rounded-xl bg-neon-gradient px-4 py-2 font-semibold disabled:opacity-40">Adicionar ao inventário</button>
        </form>
      ) : product.canSync && (
        <button disabled={loading} onClick={() => handleSyncExistingProduct(product.id)}
          className="rounded-xl bg-neon-gradient px-4 py-2 font-semibold">
          {product.enebaStatus === "pending" ? "Associar e sincronizar na Sandbox" : "Verificar estado na Sandbox"}
        </button>
      )}
      {feedback}
    </div>
  );
}
