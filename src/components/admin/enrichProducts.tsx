"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useRef, useState, useEffect } from "react";
import type { ProductRow } from "@/src/lib/admin/catalog";
import type { previewContent } from "@/src/lib/admin/steam";

type Result = Awaited<ReturnType<typeof previewContent>> & { revision: string };
type Item = { data?: Result; error?: string; saved?: boolean };
const button = "rounded-lg border border-neon-pink/50 px-3 py-2 text-sm text-white disabled:opacity-40";

export default function EnrichProducts({ rows }: { rows: ProductRow[] }) {
  const router = useRouter();
  const [results, setResults] = useState<Record<string, Item>>({});
  const [progress, setProgress] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  const ready = rows.filter(({ id }) => {
    const item = results[id];
    return item?.data?.selected && Object.keys(item.data.additions).length && !item.saved;
  });
  const errors = rows.filter(p => results[p.id]?.error);
  const saved = rows.filter(p => results[p.id]?.saved);
  const checked = Object.keys(results).length;

  async function run(batch: ProductRow[], action: "preview" | "apply", candidate?: number) {
    if (running.current || !batch.length) return;
    const controller = new AbortController();
    running.current = controller;
    setConfirmed(false);
    let done = 0;
    setProgress("0 / " + batch.length);
    const queue = [...batch];
    async function worker() {
      while (queue.length && !controller.signal.aborted) {
        const row = queue.shift()!;
        const previous = results[row.id]?.data;
        const apply = action === "apply";
        let result: Item;
        try {
          const response = await fetch("/api/admin/steam/enrich", {
            method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
            body: JSON.stringify({ id: row.id, action, candidate: apply ? previous?.selected : candidate,
              ...(apply && { rightsConfirmed: confirmed, revision: previous?.revision }) }),
          });
          if (!response.ok) throw new Error();
          result = apply ? { saved: true } : { data: await response.json() };
        } catch {
          result = { error: "Could not verify or save. Refresh the preview or check the game in the editor." };
        }
        setResults(old => ({ ...old, [row.id]: result }));
        setProgress(++done + " / " + batch.length);
      }
    }
    await Promise.all([worker(), worker()]);
    running.current = null;
    setProgress("");
    if (action === "apply") router.refresh();
  }

  return (
    <section className="space-y-4 rounded-2xl border border-white/10 bg-zinc-950 p-4 text-sm">
      <h2 className="font-gabarito text-xl font-bold">Steam content preview</h2>
      <p className="text-zinc-400">Search Steam by title. Check every edition and platform. Only empty fields will be filled. Correct existing App IDs in the product editor.</p>
      <div className="flex flex-wrap items-center gap-3">
        <button className={button} disabled={!!progress} onClick={() => run(rows, "preview")}>Preview matches</button>
        {!!errors.length && <button className={button} disabled={!!progress} onClick={() => run(errors, "preview")}>Retry failed</button>}
        <span role="status">{progress || checked + " checked"} · {ready.length} ready · {errors.length} failed · {saved.length} saved</span>
      </div>
      {rows.map(p => {
        const item = results[p.id];
        const data = item?.data;
        const add = data?.additions;
        return (
          <article key={p.id} className="space-y-2 border-t border-white/10 pt-3">
            <h3 className="font-bold">{p.name} · {p.platform} · {p.region}</h3>
            {item?.saved && <p className="text-neon-green">Saved</p>}
            {item?.error && <p className="text-amber-300">{item.error}</p>}
            {data && (
              <>
                <p className="text-zinc-300">{data.automatic ? "Exact Steam match" : data.selected ? "Manually selected" :
                  data.candidates.length ? "Review title and edition" : "No match. Use the editor to enter a verified App ID."}</p>
                <div className="flex flex-wrap gap-2">
                  {data.candidates.map(c => (
                    <button className={button} key={c.id} disabled={!!progress || data.selected === c.id}
                      onClick={() => run([p], "preview", c.id)}>{c.name} · {c.id}{data.selected === c.id && " ✓"}</button>
                  ))}
                </div>
                {data.selected && add && (
                  <>
                    <div className="flex flex-wrap gap-2">
                      {add.image && <Image unoptimized width={60} height={90} src={add.image} alt="Cover" />}
                      {add.heroImage && <Image unoptimized width={210} height={90} src={add.heroImage} alt="Hero" />}
                      {add.gallery?.map(url => <Image unoptimized key={url} width={110} height={62} src={url} alt="Gallery" className="self-center" />)}
                    </div>
                    <p className="text-xs text-zinc-300">{Object.keys(add).join(" · ") || "No new fields available"}</p>
                    {add.description && <p>{add.description}</p>}
                    <button className="text-neon-pink" disabled={!!progress} onClick={() => {
                      setConfirmed(false);
                      setResults(old => ({ ...old, [p.id]: {} }));
                    }}>Skip this game</button>
                  </>
                )}
              </>
            )}
          </article>
        );
      })}
      {!!ready.length && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <label><input type="checkbox" checked={confirmed} disabled={!!progress} onChange={e => setConfirmed(e.target.checked)} /> I verified the matches and commercial usage rights for all proposed content.</label>
          <button className={button} disabled={!confirmed || !!progress} onClick={() => run(ready, "apply")}>Save missing fields ({ready.length})</button>
        </div>
      )}
    </section>
  );
}
