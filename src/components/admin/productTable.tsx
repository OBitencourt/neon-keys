"use client";

import { label as pt } from "./labels";
import Link from "next/link";
import Image from "next/image";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ProductRow, SelectedProduct } from "@/src/lib/admin/catalog";
import type { CatalogAction } from "@/src/lib/eneba/commercialReview";
import { getProductUrl } from "@/src/utils/slug";
import { ProductOperations } from "./productOperations";
import RegionalReview from "./regionalReview";
import EnrichProducts from "./enrichProducts";

type Props = {
  section: "products" | "inventory" | "eneba";
  rows: ProductRow[]; platforms: string[]; total: number; pageSize: number; page: number;
  filters: Record<string, string>; showImport: boolean;
  candidates: SelectedProduct[];
};

const actions = { approve: "Aprovar", activate: "Ativar", deactivate: "Desativar" };
type Result = { changed: number; skipped: { id: string; name: string; reason: string }[] };

const field = "min-w-0 rounded-xl border border-white/10 bg-zinc-950 px-3 py-2.5 text-sm focus:border-neon-pink";
const primary = "rounded-xl bg-neon-gradient px-4 py-2.5 text-sm font-bold disabled:opacity-40";
const descriptions = {
  products: "Faça a gestão dos jogos, preços e imagens.",
  inventory: "Apenas chaves locais. A reposição mantém o estado de ativação.",
  eneba: "Sincronização apenas na Sandbox. Production apenas para leitura. Verifique as associações antigas.",
};

export default function ProductTable({ section, rows, page, total, pageSize, platforms, filters, showImport, candidates }: Props) {
  const router = useRouter();
  const [selected, setSelected] = useState<SelectedProduct[]>([]);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [batch, setBatch] = useState(false);
  const [regions, setRegions] = useState(false);
  const locked = running || batch || regions;
  const ids = new Set(selected.map(p => p.id));
  const selection = rows.filter(p => ids.has(p.id));
  const onPage = selection.length === selected.length;
  const sameRegion = onPage && selection.length > 1 && selection.every(p =>
    p.regionalRevision && p.originalRegions[0] === selection[0].originalRegions[0]);
  const [current, setCurrent] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const active = rows.find(row => row.id === current);
  const catalog = section === "products";
  const eneba = section === "eneba";
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const link = (n: number) => "?" + new URLSearchParams({ ...filters, page: String(n) });
  const title = { products: "Produtos", inventory: "Inventário", eneba: "Eneba" }[section];

  function toggle(products: ProductRow[], checked: boolean) {
    const changed = new Set(products.map(p => p.id));
    setSelected(checked
      ? [...selected, ...products.filter(p => !ids.has(p.id)).map(p => ({ id: p.id, revision: p.revision ?? "" }))]
      : selected.filter(p => !changed.has(p.id)));
  }

  async function apply(action: CatalogAction) {
    const note = action === "approve" ? "A aprovação confirma as edições e restrições dos jogos elegíveis."
      : action === "activate" ? "Os jogos aprovados ficam públicos, mesmo sem stock." : "Os jogos deixam de aparecer na loja.";
    if (!window.confirm(`${actions[action]} na Neon Keys? ${selected.length} selecionados em todas as páginas. ${note} Os impedimentos serão indicados no resultado.`)) return;
    setRunning(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch("/api/admin/products/bulk", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, filters, rows: selected }),
      });
      if (!response.ok) throw new Error();
      setResult(await response.json());
      setSelected([]);
      router.refresh();
    } catch {
      setError("Não foi possível confirmar o lote. Atualize a tabela antes de repetir.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-gabarito text-4xl font-bold">{title}</h1>
          <p className="mt-1 text-sm text-neon-gray">{descriptions[section]}</p>
        </div>
        {catalog && <Link className={primary} href="/admin/products/new">+ Novo produto</Link>}
        {eneba && showImport && <Link className={primary} href="/admin/products/import">Importar da Eneba</Link>}
      </header>
      {eneba && (
        <p className="rounded-xl border border-white/10 bg-zinc-950 p-4 text-sm text-zinc-300">
          Associações e últimos estados registados. Filtre por problemas para consultar falhas. A migração e a ativação de Declared Stock estão indisponíveis.
        </p>
      )}
      <form className="grid gap-2 sm:grid-cols-3 xl:grid-cols-[1.6fr_repeat(4,1fr)_auto]">
        <input aria-label="Pesquisar produtos" className={field} name="q" defaultValue={filters.q} maxLength={100} placeholder="Pesquisar por nome" />
        <select aria-label="Plataforma" className={field} name="platform" defaultValue={filters.platform}>
          <option value="">Todas as plataformas</option>
          {platforms.map(p => <option key={p}>{p}</option>)}
        </select>
        <select aria-label="Estado do produto" className={field} name="status" defaultValue={filters.status}>
          <option value="">Todos os estados</option>
          <option value="active">Ativo</option><option value="inactive">Inativo</option>
          <option value="discontinued">Descontinuado</option>
        </select>
        <select aria-label="Filtro" className={field} name="filter" defaultValue={filters.filter}>
          <option value="">Todos os resultados</option>
          <option value="empty">Esgotados</option>
          <option value="images">Imagens em falta</option>
          <option value="missing">Conteúdo em falta</option>
          <option value="review">Revisão comercial</option>
          <option value="unverified">Associações por verificar</option>
          <option value="pendingStock">Stock pendente</option>
          <option value="failed">Problemas da Eneba</option>
        </select>
        <select aria-label="Ordenar" className={field} name="sort" defaultValue={filters.sort}>
          <option value="newest">Mais recentes</option><option value="name">Nome A–Z</option>
          <option value="price">Preço ↑</option><option value="stock">Stock ↑</option>
        </select>
        <button className={field + " font-semibold hover:border-neon-pink"}>Aplicar</button>
      </form>
      <div className="flex flex-wrap items-center gap-4 text-sm text-zinc-400">
        <span>{total} resultados</span>
        <Link className="hover:text-white" href={"/admin/" + section}>Limpar filtros</Link>
        {catalog && !!rows.length && (
          <>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-pink-500" checked={selection.length === rows.length}
                disabled={locked} onChange={e => toggle(rows, e.target.checked)} />
              Selecionar página
            </label>
            <button disabled={locked || !candidates.length} className="text-neon-pink disabled:opacity-50"
              onClick={() => setSelected(candidates)}>Selecionar todos os elegíveis ({candidates.length})</button>
            {!!selected.length && <button disabled={locked} onClick={() => setSelected([])}>Limpar seleção</button>}
            {sameRegion && <button className={field} disabled={batch || running} onClick={() => setRegions(!regions)}>
              {regions ? "Fechar revisão" : "Rever países em lote"}
            </button>}
            {onPage && <button disabled={regions || running || !selected.length} className={field + " ml-auto text-white disabled:opacity-50"}
              onClick={() => setBatch(!batch)}>{batch ? "Fechar pré-visualização" : "Pesquisar conteúdo Steam"} ({selected.length})</button>}
          </>
        )}
      </div>
      {catalog && !!selected.length && !batch && !regions && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>{running ? "A processar…" : `${selected.length} selecionados · ${selection.length} nesta página`}</span>
          {(Object.keys(actions) as CatalogAction[]).map(action => (
            <button key={action} disabled={running} className={field + " disabled:opacity-50"}
              onClick={() => apply(action)}>{actions[action]} selecionados</button>
          ))}
          <p className="w-full text-xs text-zinc-400">Apenas importações comerciais sem sincronização. A seleção abrange os filtros aplicados. Os jogos com pendências serão ignorados e identificados no resultado.</p>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {result && <div className="text-sm" role="status">
        <p>{result.changed} produtos atualizados · {result.skipped.length} ignorados</p>
        {!!result.skipped.length && <details className="mt-2 text-amber-400">
          <summary className="cursor-pointer">Ver produtos ignorados e motivos</summary>
          <ul className="mt-2 max-h-64 space-y-2 overflow-auto">
            {result.skipped.map(item => <li key={item.id}>
              <Link className="underline" href={"/admin/products/" + item.id}>{item.name}</Link> · {item.reason}
            </li>)}
          </ul>
        </details>}
      </div>}
      {batch && <EnrichProducts rows={selection} />}
      {regions && sameRegion && <RegionalReview rows={selection} close={() => { setRegions(false); setSelected([]); }} />}
      {!rows.length && <p className="rounded-xl border border-white/10 p-8 text-center text-neon-gray">Nenhum produto encontrado.</p>}
      {!!rows.length && (
        <table className="block w-full text-left text-sm lg:table">
          <thead className="hidden text-xs text-zinc-400 lg:table-header-group">
            <tr className="[&>th]:px-3 [&>th]:py-3">
              <th>Produto</th><th>Plataforma / Região</th>
              {section !== "inventory" && <th>Preço</th>}
              <th>Stock local</th><th>Estado</th><th>Eneba</th><th>Ações</th>
            </tr>
          </thead>
          <tbody className="grid gap-3 sm:grid-cols-2 lg:table-row-group">
            {rows.map(p => (
              <tr key={p.id} className="grid min-w-0 gap-2 rounded-xl border border-white/10 bg-zinc-950 p-4 lg:table-row lg:border-x-0 lg:[&>td]:px-3 lg:[&>td]:py-3">
                <td>
                  <div className="flex items-center gap-3">
                    {catalog && <input type="checkbox" disabled={locked} className="accent-pink-500" aria-label={"Selecionar " + p.name}
                      checked={ids.has(p.id)} onChange={e => toggle([p], e.target.checked)} />}
                    {p.image.startsWith("https://") ?
                      <Image unoptimized src={p.image} width={36} height={54} alt="" className="h-[54px] rounded-md object-cover" /> :
                      <span className="grid h-[54px] w-9 shrink-0 place-items-center rounded-md bg-neon-gradient-soft font-bold">{p.name.match(/[\p{L}\p{N}]/u)?.[0] ?? "–"}</span>}
                    <Link className="max-w-60 font-semibold wrap-anywhere hover:text-neon-pink" href={"/admin/products/" + p.id}>{p.name}</Link>
                  </div>
                </td>
                <td>{p.platform} <span className="max-w-52 text-xs wrap-anywhere text-neon-gray lg:block">{pt(p.region.replaceAll("_", " "))}</span></td>
                {section !== "inventory" && <td>{p.price ? "€" + p.price.toFixed(2) : "Por definir"}</td>}
                <td>
                  <span className={p.stock ? "text-neon-green" : "text-amber-400"}>{p.stock} disponíveis</span>
                  {section === "inventory" && <p className="text-xs text-zinc-400">{p.reserved} reservadas · {p.delivered} entregues</p>}
                </td>
                <td>
                  {pt(p.status)}
                  {p.imported && (p.commercialApproved ? <p className="text-xs text-neon-green">Revisão aprovada</p> :
                    <details className="max-w-52 text-xs text-amber-400">
                      <summary className="cursor-pointer">Revisão comercial</summary>
                      {p.reviewReasons.map(reason => <p key={reason}>{pt(reason)}</p>)}
                    </details>)}
                </td>
                <td className="text-xs capitalize text-zinc-300">
                  <span className="lg:hidden">Eneba · </span>{pt(p.environment)} {pt(p.enebaStatus)}
                  {p.stockPending && <p className="text-amber-400 normal-case">Stock pendente · {p.failures} falhas</p>}
                  {p.commercialStatus && <p>Anúncio · {pt(p.commercialStatus)}</p>}
                  {eneba && p.issues.length > 0 && (
                    <details className="mt-1 normal-case">
                      <summary className="cursor-pointer text-amber-400">Histórico de problemas ({p.issues.length})</summary>
                      {p.issues.map((issue, index) => <p key={index}>{issue.date} · {pt(issue.label)}</p>)}
                    </details>
                  )}
                </td>
                <td>
                  <div className="flex flex-wrap gap-3 text-xs font-semibold">
                    <Link className="text-neon-pink" href={"/admin/products/" + p.id}>Editar</Link>
                    {p.status === "active" && <Link href={getProductUrl(p)}>Ver</Link>}
                    {(!eneba || p.canSync) &&
                      <button className="text-neon-green" onClick={() => { setCurrent(p.id); dialog.current?.showModal(); }}>
                        {current === p.id ? "Fechar" : eneba ? "Gerir" : "Adicionar chaves"}
                      </button>}
                  </div>

                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <dialog ref={dialog} onClose={() => setCurrent("")} aria-label={eneba ? "Gerir Eneba" : "Repor stock"}
        className="fixed inset-0 m-auto max-h-[85dvh] w-[min(94%,560px)] overflow-auto rounded-2xl bg-zinc-950 p-3 text-white backdrop:bg-black/70">
        <button onClick={() => dialog.current?.close()} className="mb-2 block px-3 py-2 text-sm">Fechar ×</button>
        {active && <ProductOperations key={active.id} product={active} mode={eneba ? "eneba" : "keys"} />}
      </dialog>
      <nav aria-label="Paginação" className="flex items-center justify-end gap-4 text-sm">
        {!locked && page > 1 && <Link href={link(Math.min(page - 1, pages))}>← Anterior</Link>}
        <span className="text-zinc-400">Página {page} de {pages}</span>
        {!locked && page < pages && <Link href={link(page + 1)}>Seguinte →</Link>}
      </nav>
    </section>
  );
}
