"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ALL_COUNTRIES } from "@/src/config/regions";
import type { ProductRow } from "@/src/lib/admin/catalog";
import CountryMultiSelect from "./countryMultiSelect";

export default function RegionalReview({ rows, close }: { rows: ProductRow[]; close: () => void }) {
  const router = useRouter();
  const [countries, setCountries] = useState<string[]>([]);
  const [verified, setVerified] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function save() {
    setBusy(true);
    setError(false);
    try {
      const result = await fetch("/api/admin/eneba/regions", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countries, rows: rows.map(p => ({
          id: p.id, revision: p.regionalRevision, confirmed: verified.includes(p.id),
        })) }),
      });
      if (!result.ok) throw new Error();
      router.refresh();
      close();
    } catch { setError(true); }
    finally { setBusy(false); }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-white/10 bg-zinc-950 p-4 text-sm">
      <h2 className="font-bold">Revisão regional · {rows[0].originalRegions[0]}</h2>
      <p>Consulte as restrições de cada edição na Eneba e no fornecedor. Assinale apenas jogos com exatamente os mesmos países de ativação. Os produtos continuarão inativos e por aprovar.</p>
      <CountryMultiSelect label="Países de ativação confirmados" value={countries} options={ALL_COUNTRIES}
        onChange={values => { setCountries(values); setVerified([]); }}
        inputClass="w-full rounded-xl border border-white/10 bg-black p-3" labelClass="mb-2 block" />
      {rows.map(p => <label key={p.id} className="block">
        <input type="checkbox" disabled={busy || !countries.length} checked={verified.includes(p.id)}
          onChange={e => setVerified(e.target.checked ? [...verified, p.id] : verified.filter(id => id !== p.id))} />
        {" "}Confirmei todos os países e exceções de {p.name} · {p.platform}
      </label>)}
      <button onClick={save} disabled={busy || !countries.length || verified.length !== rows.length}
        className="rounded-xl bg-neon-gradient px-4 py-2 font-bold disabled:opacity-40">Guardar países nos rascunhos</button>
      {error && <p role="alert">Não foi possível aplicar o lote. Atualize e verifique se os produtos têm a mesma origem e região.</p>}
    </section>
  );
}
