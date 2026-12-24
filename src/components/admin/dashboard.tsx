import { label as pt } from "./labels";
import Link from "next/link";
import type { overview } from "@/src/lib/admin/catalog";

export default function Dashboard({ data }: { data: Awaited<ReturnType<typeof overview>> }) {
  const groups = [
    ["Catálogo", [["Produtos", data.products], ["Ativos", data.active], ["Esgotados", data.empty]]],
    ["Chaves locais", [["Disponíveis", data.available], ["Reservadas", data.reserved], ["Entregues", data.delivered]]],
    ["Encomendas", [["A aguardar pagamento", data.pending], ["Pagas, por entregar", data.deliveries]]],
    ["Eneba", [["Importações e associações a rever", data.review], ["Falhas ou alertas", data.issues], ["Stock pendente", data.stockPending]]],
  ] as const;
  return (
    <section className="space-y-7">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-gabarito text-4xl font-bold">Visão geral</h1>
          <p className="mt-1 text-sm text-neon-gray">Atividade da loja e inventário local</p>
        </div>
        <Link href="/admin/products/new" className="rounded-xl bg-neon-gradient px-5 py-3 text-sm font-bold">+ Novo produto</Link>
      </header>
      <div className="grid gap-4 sm:grid-cols-2">
        {groups.map(([group, stats]) => (
          <section key={group} className="rounded-2xl border border-white/10 bg-zinc-950 p-5">
            <h2 className="mb-4 font-gabarito text-lg font-bold">{group}</h2>
            <dl className="flex gap-4">
              {stats.map(([label, count], i) => (
                <div key={label} className="flex-1">
                  <dt className="text-xs text-zinc-400">{label}</dt>
                  <dd className={`mt-1 font-gabarito text-3xl font-semibold ${i === 0 ? "text-neon-pink" : ""}`}>{count}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <section>
        <h2 className="mb-3 font-gabarito text-xl font-bold">Encomendas recentes</h2>
        {!data.recent.length && <p className="text-sm text-neon-gray">Ainda não existem encomendas.</p>}
        {data.recent.map(order => (
          <div className="grid grid-cols-2 items-center gap-2 border-t border-white/10 py-4 text-sm sm:grid-cols-5" key={order.id}>
            <span className="font-mono">#{order.id}</span>
            <time className="text-zinc-400" dateTime={order.date}>{order.date.slice(0, 10)}</time>
            <span>Pagamento · {pt(order.payment)}</span>
            <span>Entrega · {pt(order.delivery)}</span>
            <strong className="sm:text-right">€{(order.total / 100).toFixed(2)}</strong>
          </div>
        ))}
      </section>
    </section>
  );
}
