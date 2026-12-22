"use client";

import Link from "next/link";
import { useState } from "react";

type Row = {
  id: string; name: string; platform: string; drm: string; region: string; type: string;
  status: string; localPrice: number | null; referencePrice: number;
  action: string; linked: boolean; reasons: string[]; missing: string[];
};
type Preview = {
  rows: Row[]; revision: string; canPersist: boolean;
  completed?: number; failed?: string[]; persisted?: boolean;
};

const labels: Record<string, string> = {
  createDraft: "New draft", updateMetadata: "Update metadata", unchanged: "Imported",
  review: "Review", incompatible: "Incompatible", duplicate: "Duplicate",
  verifyRegion: "Check activation countries", notConfirmedGame: "Not a game",
  checkListing: "Listing unavailable", verifyVisibility: "Check visibility",
  notSellable: "Not sellable", existingCandidate: "Possible local match",
  conflictingLink: "Conflicting link", ambiguousIdentity: "Ambiguous match",
  verifyDrm: "Unknown DRM", checkPrice: "Check price", onHold: "Units on hold",
  manualLink: "Manual link", missingSlug: "Missing slug", declaredStock: "Declared stock",
};
const field = "min-w-0 rounded-xl border border-white/10 bg-black px-3 py-2.5 text-sm text-white focus:border-neon-pink";
const button = "rounded-xl bg-neon-gradient px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40";
const euro = (n: number) => new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" }).format(n);
const filters = ["platform", "region", "status"] as const;
const selectable = (row: Row) => ["createDraft", "updateMetadata"].includes(row.action);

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
      setError("Could not verify the selection. Reload the preview before retrying.");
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
          <p className="mb-2 text-xs font-bold tracking-[0.2em] text-neon-pink uppercase">Inventory management</p>
          <h1 className="font-gabarito text-3xl font-bold sm:text-4xl">Import from Eneba</h1>
          <p className="mt-2 text-sm text-neon-gray">Synthetic seller catalog · Dry run · No keys or live listings</p>
        </div>
        <button className={button} disabled={busy} onClick={() => run("preview")}>
          {busy ? "Checking…" : preview ? "Reload preview" : "Preview catalog"}
        </button>
      </header>
      {error && <p role="alert" className="text-red-400">{error}</p>}
      {preview && (
        <>
          {preview.completed != null && (
            <p role="status" className="rounded-xl border border-white/10 p-4 text-sm">
              {preview.persisted ? "Saved to staging" : "Simulation only · Reload to reset"} · {preview.completed} processed · {preview.failed?.length} failed
              {preview.failed?.length ? " · " + rows.filter((p) => preview.failed?.includes(p.id)).map((p) => p.name).join(", ") : ""}
            </p>
          )}
          <section className="space-y-4 rounded-2xl border border-white/10 bg-zinc-950 p-4 sm:p-6">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <input aria-label="Search games" className={field + " lg:col-span-2"} placeholder="Search by name" value={search} onChange={(e) => setSearch(e.target.value)} />
              {filters.map((key) => (
                <select key={key} aria-label={key} className={field} value={filter[key]} onChange={(e) => setFilter({ ...filter, [key]: e.target.value })}>
                  <option value="">All {key === "status" ? "statuses" : key + "s"}</option>
                  {[...new Set(rows.map((p) => p[key]))].sort().map((item) => <option key={item}>{item}</option>)}
                </select>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-4 text-sm text-neon-gray">
              <span>{visible.length} of {rows.length} listings · {ids.length} selected</span>
              <button disabled={busy || review || !options.length} className="text-neon-pink disabled:opacity-40" onClick={() => setIds([...new Set([...ids, ...options.map((p) => p.id)])])}>Select eligible results</button>
              <button disabled={busy || review} onClick={() => setIds([])}>Clear</button>
              <button className={button + " ml-auto"} disabled={busy || !ids.length || review} onClick={() => setReview(true)}>Review selection</button>
            </div>
            {review && (
              <div className="space-y-3 rounded-xl border border-neon-pink/40 bg-black p-4 text-sm">
                <h2 className="font-bold">{selected.filter((p) => p.action === "createDraft").length} inactive drafts · {selected.filter((p) => p.action === "updateMetadata").length} metadata updates</h2>
                <p>{selected.map((p) => p.name).join(" · ")}</p>
                <p className="text-neon-gray">Review edition, countries, genre, artwork, description and local price. Remote prices are references only. No local stock will be added.</p>
                <div className="flex flex-wrap gap-4">
                  <button disabled={busy} onClick={() => setReview(false)}>Back</button>
                  <button disabled={busy} className={button} onClick={() => run("simulate")}>Confirm simulation</button>
                  {preview.canPersist && <button disabled={busy} className={button} onClick={() => run("confirm")}>Save test drafts to staging</button>}
                </div>
              </div>
            )}
            {!visible.length && <p className="py-6 text-center text-neon-gray">No matching listings.</p>}
            {visible.map((row) => (
              <label key={row.id} className="flex items-start gap-3 rounded-xl border border-white/10 bg-black p-4">
                <input type="checkbox" className="mt-1 accent-pink-500" checked={ids.includes(row.id)}
                  disabled={busy || review || !selectable(row)}
                  onChange={(e) => setIds(e.target.checked ? [...ids, row.id] : ids.filter((id) => id !== row.id))} />
                <div className="grid min-w-0 flex-1 gap-3 text-sm sm:grid-cols-[2fr_1fr_1fr]">
                  <div>
                    <p className="font-bold">{row.name}</p>
                    <p className="mt-1 text-xs text-neon-gray">{row.platform} · DRM {row.drm} · {row.region} · {row.type} · {row.status}</p>
                  </div>
                  <div>Reference {euro(row.referencePrice / 100)}
                    <p className="mt-1 text-xs text-neon-gray">Local {row.localPrice ? euro(row.localPrice) : "price required"}</p>
                  </div>
                  <div className={selectable(row) || row.linked ? "text-neon-green" : "text-amber-400"}>
                    {labels[row.action]}{row.linked && row.action !== "unchanged" && " · Linked"}
                    <p className="mt-1 text-xs text-neon-gray">{row.reasons.map((r) => labels[r] ?? r).join(" · ")}</p>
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
