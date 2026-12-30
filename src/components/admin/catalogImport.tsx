"use client";

import { label as pt } from "./labels";
import Link from "next/link";
import { useState } from "react";

type Row = {
  id: string; name: string; platform: string; drm: string; region: string; type: string;
  status: string; localPrice: number | null; referencePrice: number;
  action: string; canImport: boolean; reviewDraft: boolean; linked: boolean; reasons: string[]; missing: string[];
};
type Preview = {
  rows: Row[]; revision: string; canPersist: boolean;
  completed?: number; failed?: string[]; persisted?: boolean;
};

const labels: Record<string, string> = {
  createDraft: "Novo rascunho", updateMetadata: "Atualizar metadados", unchanged: "Importado",
  review: "Revisão", incompatible: "Incompatível", duplicate: "Duplicado",
  verifyRegion: "Região por confirmar", notConfirmedGame: "Tipo incompatível",
  checkListing: "Anúncio indisponível", verifyVisibility: "Verificar visibilidade",
  notSellable: "Venda indisponível", existingCandidate: "Possível correspondência local",
  conflictingLink: "Associação em conflito", ambiguousIdentity: "Correspondência ambígua",
  verifyDrm: "DRM desconhecido", checkPrice: "Verificar preço", onHold: "Unidades retidas",
  manualLink: "Associação manual", missingSlug: "Falta o slug", declaredStock: "Declared Stock",
};
const field = "min-w-0 rounded-xl border border-white/10 bg-black px-3 py-2.5 text-sm text-white focus:border-neon-pink";
const button = "rounded-xl bg-neon-gradient px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40";
const euro = (n: number) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR" }).format(n);
const filters = ["platform", "region", "status"] as const;
const selectable = (row: Row) => row.canImport;
const filterLabels = { platform: "Todas as plataformas", region: "Todas as regiões", status: "Todos os estados" };

export default function CatalogImport() {
  const [preview, setPreview] = useState<Preview>();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState({ platform: "", region: "", status: "" });
  const [ids, setIds] = useState<string[]>([]);
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rows = preview?.rows ?? [];
  const visible = rows.filter((p) => p.name.toLowerCase().includes(search.toLowerCase().trim()) &&
    filters.every((key) => !filter[key] || filter[key] === p[key]));
  const options = visible.filter(selectable);
  const groups = [
    { title: "Selecionar todos os elegíveis", rows: options.filter(p => !p.reviewDraft) },
    { title: "Selecionar todos em revisão", rows: options.filter(p => p.reviewDraft) },
    { title: "Selecionar todos os importáveis", rows: options },
  ];
  const selected = rows.filter((p) => ids.includes(p.id));

  async function run(action: "preview" | "simulate" | "confirm") {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/eneba/import", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "preview" ? {} : { action, ids, revision: preview?.revision }),
      });
      if (!response.ok) throw new Error();
      setPreview(await response.json());
      setIds([]);
      setReview(false);
    } catch {
      setError("Não foi possível verificar a seleção. Atualize a pré-visualização e tente novamente.");
      setReview(false);
      setIds([]);
      setPreview(undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-6 text-white">
      <Link href="/admin/eneba" className="text-sm font-semibold text-neon-pink hover:underline">← Eneba</Link>
      <header className="flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="mb-2 text-xs font-bold tracking-[0.2em] text-neon-pink uppercase">Gestão do inventário</p>
          <h1 className="font-gabarito text-3xl font-bold sm:text-4xl">Importar da Eneba</h1>
          <p className="mt-2 text-sm text-neon-gray">Catálogo sintético · Simulação sem chaves nem anúncios reais</p>
        </div>
        <button className={button} disabled={busy} onClick={() => run("preview")}>
          {busy ? "A verificar…" : preview ? "Atualizar pré-visualização" : "Pré-visualizar catálogo"}
        </button>
      </header>
      {error && <p role="alert" className="text-red-400">{error}</p>}
      {preview && (
        <>
          {preview.completed != null && (
            <p role="status" className="rounded-xl border border-white/10 p-4 text-sm">
              {preview.persisted ? "Guardado na staging" : "Simulação · Atualize para repor"} · {preview.completed} processados · {preview.failed?.length} com falha
              {preview.failed?.length ? " · " + rows.filter((p) => preview.failed?.includes(p.id)).map((p) => p.name).join(", ") : ""}
            </p>
          )}
          <section className="space-y-4 rounded-2xl border border-white/10 bg-zinc-950 p-4 sm:p-6">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <input aria-label="Pesquisar jogos" className={field + " lg:col-span-2"} placeholder="Pesquisar por nome" value={search} onChange={(e) => setSearch(e.target.value)} />
              {filters.map((key) => (
                <select key={key} aria-label={filterLabels[key]} className={field} value={filter[key]} onChange={(e) => setFilter({ ...filter, [key]: e.target.value })}>
                  <option value="">{filterLabels[key]}</option>
                  {[...new Set(rows.map((p) => p[key]))].sort().map((item) => <option key={item} value={item}>{key === "platform" ? item : pt(item)}</option>)}
                </select>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-4 text-sm text-neon-gray">
              <span>{visible.length} de {rows.length} anúncios · {ids.length} selecionados</span>
              {groups.map(group => (
                <button key={group.title} disabled={busy || review || !group.rows.length}
                  className="text-neon-pink disabled:opacity-40"
                  onClick={() => setIds(group.rows.map(p => p.id))}>{group.title} ({group.rows.length})</button>
              ))}
              <button disabled={busy || review} onClick={() => setIds([])}>Limpar</button>
              <button className={button + " ml-auto"} disabled={busy || !ids.length || review} onClick={() => setReview(true)}>Rever seleção</button>
            </div>
            {review && (
              <div className="space-y-3 rounded-xl border border-neon-pink/40 bg-black p-4 text-sm">
                <h2 className="font-bold">{selected.filter((p) => p.action === "createDraft").length} elegíveis · {selected.filter(p => p.reviewDraft).length} rascunhos em revisão · {selected.filter((p) => p.action === "updateMetadata").length} atualizações de metadados</h2>
                <p>{selected.map((p) => p.name).join(" · ")}</p>
                <p className="text-neon-gray">Verifique edição, países, género, imagens, descrição e preço local. O preço externo é indicativo. Os rascunhos ficam inativos, sem stock nem sincronização.</p>
                <div className="flex flex-wrap gap-4">
                  <button disabled={busy} onClick={() => setReview(false)}>Voltar</button>
                  <button disabled={busy} className={button} onClick={() => run("simulate")}>Confirmar simulação</button>
                  {preview.canPersist && <button disabled={busy} className={button} onClick={() => run("confirm")}>Guardar rascunhos de teste na staging</button>}
                </div>
              </div>
            )}
            {!visible.length && <p className="py-6 text-center text-neon-gray">Nenhum anúncio encontrado.</p>}
            {visible.map((row) => (
              <label key={row.id} className="flex items-start gap-3 rounded-xl border border-white/10 bg-black p-4">
                <input type="checkbox" className="mt-1 accent-pink-500" checked={ids.includes(row.id)}
                  disabled={busy || review || !selectable(row)}
                  onChange={(e) => setIds(e.target.checked ? [...ids, row.id] : ids.filter((id) => id !== row.id))} />
                <div className="grid min-w-0 flex-1 gap-3 text-sm sm:grid-cols-[2fr_1fr_1fr]">
                  <div>
                    <p className="font-bold">{row.name}</p>
                    <p className="mt-1 text-xs text-neon-gray">{row.platform} · DRM {row.drm} · {pt(row.region)} · {pt(row.type)} · {pt(row.status)}</p>
                  </div>
                  <div>Referência {euro(row.referencePrice / 100)}
                    <p className="mt-1 text-xs text-neon-gray">Local {row.localPrice ? euro(row.localPrice) : "preço em falta"}</p>
                  </div>
                  <div className={selectable(row) || row.linked ? "text-neon-green" : "text-amber-400"}>
                    {row.reviewDraft ? "Rascunho em revisão" : row.action === "review" ? "Importação bloqueada" : labels[row.action]}{row.linked && row.action !== "unchanged" && " · Associado"}
                    <p className="mt-1 text-xs text-neon-gray">{row.reasons.map((r) => labels[r] ?? "Metadados em falta").join(" · ")}</p>
                  </div>
                </div>
              </label>
            ))}
          </section>
        </>
      )}
    </section>
  );
}
