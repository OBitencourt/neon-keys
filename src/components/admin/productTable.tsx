"use client";

import Link from "next/link";
import Image from "next/image";
import { useRef, useState } from "react";
import type { ProductRow } from "@/src/lib/admin/catalog";
import { getProductUrl } from "@/src/utils/slug";
import { ProductOperations } from "./productOperations";
import EnrichProducts from "./enrichProducts";

type Props = {
  section: "products" | "inventory" | "eneba";
  rows: ProductRow[]; platforms: string[]; total: number; pageSize: number; page: number;
  filters: Record<string, string>; showImport: boolean;
};

const field = "min-w-0 rounded-xl border border-white/10 bg-zinc-950 px-3 py-2.5 text-sm focus:border-neon-pink";
const primary = "rounded-xl bg-neon-gradient px-4 py-2.5 text-sm font-bold disabled:opacity-40";
const descriptions = {
  products: "Manage local games, pricing and artwork.",
  inventory: "Local keys only. Restocking keeps the current activation status.",
  eneba: "Sandbox sync only. Production is read-only. Verify legacy links before use.",
};

export default function ProductTable({ section, rows, page, total, pageSize, platforms, filters, showImport }: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [batch, setBatch] = useState(false);
  const [current, setCurrent] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const active = rows.find(row => row.id === current);
  const catalog = section === "products";
  const eneba = section === "eneba";
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const link = (n: number) => "?" + new URLSearchParams({ ...filters, page: String(n) });
  const title = { products: "Products", inventory: "Inventory", eneba: "Eneba" }[section];

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-gabarito text-4xl font-bold">{title}</h1>
          <p className="mt-1 text-sm text-neon-gray">{descriptions[section]}</p>
        </div>
        {catalog && <Link className={primary} href="/admin/products/new">+ New product</Link>}
        {eneba && showImport && <Link className={primary} href="/admin/products/import">Import from Eneba</Link>}
      </header>
      {eneba && (
        <p className="rounded-xl border border-white/10 bg-zinc-950 p-4 text-sm text-zinc-300">
          Seller links and last recorded states · Filter by issues to review failures.
          Inventory migration and Declared Stock activation are unavailable.
        </p>
      )}
      <form className="grid gap-2 sm:grid-cols-3 xl:grid-cols-[1.6fr_repeat(4,1fr)_auto]">
        <input aria-label="Search products" className={field} name="q" defaultValue={filters.q} maxLength={100} placeholder="Search by name" />
        <select aria-label="Platform" className={field} name="platform" defaultValue={filters.platform}>
          <option value="">All platforms</option>
          {platforms.map(p => <option key={p}>{p}</option>)}
        </select>
        <select aria-label="Product status" className={field} name="status" defaultValue={filters.status}>
          <option value="">All statuses</option>
          <option value="active">Active</option><option value="inactive">Inactive</option>
          <option value="discontinued">Discontinued</option>
        </select>
        <select aria-label="Filter" className={field} name="filter" defaultValue={filters.filter}>
          <option value="">All results</option>
          <option value="empty">Out of stock</option>
          <option value="images">Missing artwork</option>
          <option value="missing">Missing content</option>
          <option value="review">Eneba review</option>
          <option value="failed">Eneba issues</option>
        </select>
        <select aria-label="Sort" className={field} name="sort" defaultValue={filters.sort}>
          <option value="newest">Newest first</option><option value="name">Name A–Z</option>
          <option value="price">Price ↑</option><option value="stock">Stock ↑</option>
        </select>
        <button className={field + " font-semibold hover:border-neon-pink"}>Apply</button>
      </form>
      <div className="flex flex-wrap items-center gap-4 text-sm text-zinc-400">
        <span>{total} results</span>
        <Link className="hover:text-white" href={"/admin/" + section}>Reset filters</Link>
        {catalog && !!rows.length && (
          <>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-pink-500" checked={selected.length === rows.length}
                disabled={batch} onChange={e => setSelected(e.target.checked ? rows.map(r => r.id) : [])} />
              Select page
            </label>
            <button disabled={!selected.length} className={field + " ml-auto text-white disabled:opacity-50"}
              onClick={() => setBatch(!batch)}>{batch ? "Close preview" : "Find Steam content"} ({selected.length})</button>
          </>
        )}
      </div>
      {batch && <EnrichProducts rows={rows.filter(p => selected.includes(p.id))} />}
      {!rows.length && <p className="rounded-xl border border-white/10 p-8 text-center text-neon-gray">No matching products.</p>}
      {!!rows.length && (
        <table className="block w-full text-left text-sm lg:table">
          <thead className="hidden text-xs text-zinc-400 lg:table-header-group">
            <tr className="[&>th]:px-3 [&>th]:py-3">
              <th>Product</th><th>Platform / Region</th>
              {section !== "inventory" && <th>Price</th>}
              <th>Local stock</th><th>Status</th><th>Eneba</th><th>Actions</th>
            </tr>
          </thead>
          <tbody className="grid gap-3 sm:grid-cols-2 lg:table-row-group">
            {rows.map(p => (
              <tr key={p.id} className="grid min-w-0 gap-2 rounded-xl border border-white/10 bg-zinc-950 p-4 lg:table-row lg:border-x-0 lg:[&>td]:px-3 lg:[&>td]:py-3">
                <td>
                  <div className="flex items-center gap-3">
                    {catalog && <input type="checkbox" disabled={batch} className="accent-pink-500" aria-label={"Select " + p.name}
                      checked={selected.includes(p.id)} onChange={e => setSelected(e.target.checked ? [...selected, p.id] : selected.filter(id => id !== p.id))} />}
                    {p.image.startsWith("https://") ?
                      <Image unoptimized src={p.image} width={36} height={54} alt="" className="h-[54px] rounded-md object-cover" /> :
                      <span className="grid h-[54px] w-9 shrink-0 place-items-center rounded-md bg-neon-gradient-soft font-bold">{p.name.match(/[\p{L}\p{N}]/u)?.[0] ?? "–"}</span>}
                    <Link className="max-w-60 font-semibold wrap-anywhere hover:text-neon-pink" href={"/admin/products/" + p.id}>{p.name}</Link>
                  </div>
                </td>
                <td>{p.platform} <span className="max-w-52 text-xs wrap-anywhere text-neon-gray lg:block">{p.region.replaceAll("_", " ")}</span></td>
                {section !== "inventory" && <td>{p.price ? "€" + p.price.toFixed(2) : "Unset"}</td>}
                <td>
                  <span className={p.stock ? "text-neon-green" : "text-amber-400"}>{p.stock} available</span>
                  {section === "inventory" && <p className="text-xs text-zinc-400">{p.reserved} reserved · {p.delivered} delivered</p>}
                </td>
                <td className="capitalize">{p.status}</td>
                <td className="text-xs capitalize text-zinc-300">
                  <span className="lg:hidden">Eneba · </span>{p.environment} {p.enebaStatus.replaceAll("_", " ")}
                  {p.commercialStatus && <p>Listing · {p.commercialStatus}</p>}
                  {eneba && p.issues.length > 0 && (
                    <details className="mt-1 normal-case">
                      <summary className="cursor-pointer text-amber-400">Issue history ({p.issues.length})</summary>
                      {p.issues.map((issue, index) => <p key={index}>{issue.date} · {issue.label}</p>)}
                    </details>
                  )}
                </td>
                <td>
                  <div className="flex flex-wrap gap-3 text-xs font-semibold">
                    <Link className="text-neon-pink" href={"/admin/products/" + p.id}>Edit</Link>
                    {p.status === "active" && <Link href={getProductUrl(p)}>View</Link>}
                    {(!eneba || p.canSync) &&
                      <button className="text-neon-green" onClick={() => { setCurrent(p.id); dialog.current?.showModal(); }}>
                        {current === p.id ? "Close" : eneba ? "Manage" : "Add keys"}
                      </button>}
                  </div>

                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <dialog ref={dialog} onClose={() => setCurrent("")} aria-label={eneba ? "Manage Eneba" : "Restock"}
        className="fixed inset-0 m-auto max-h-[85dvh] w-[min(94%,560px)] overflow-auto rounded-2xl bg-zinc-950 p-3 text-white backdrop:bg-black/70">
        <button onClick={() => dialog.current?.close()} className="mb-2 block px-3 py-2 text-sm">Close ×</button>
        {active && <ProductOperations key={active.id} product={active} mode={eneba ? "eneba" : "keys"} />}
      </dialog>
      <nav aria-label="Pagination" className="flex items-center justify-end gap-4 text-sm">
        {page > 1 && <Link href={link(Math.min(page - 1, pages))}>← Previous</Link>}
        <span className="text-zinc-400">Page {page} of {pages}</span>
        {page < pages && <Link href={link(page + 1)}>Next →</Link>}
      </nav>
    </section>
  );
}
