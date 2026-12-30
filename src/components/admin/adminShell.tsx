"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const menu = [
  ["Visão geral", "/admin"], ["Produtos", "/admin/products"], ["Novo produto", "/admin/products/new"],
  ["Inventário", "/admin/inventory"], ["Eneba", "/admin/eneba"],
];

export default function AdminShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const active = path === "/admin/products/import" ? "/admin/eneba" :
    path.startsWith("/admin/products/") && !path.endsWith("/new") ? "/admin/products" : path;
  return (
    <main className="min-h-screen bg-black text-neon-white">
      <div className="mx-auto flex max-w-[1580px] flex-col gap-6 px-4 py-6 sm:px-7 lg:flex-row lg:gap-9 lg:py-10">
        <aside className="self-stretch lg:sticky lg:top-6 lg:w-48 lg:shrink-0 lg:self-start">
          <Link href="/admin" className="font-gabarito text-xl font-bold tracking-tight">NEON <span className="text-neon-pink">KEYS</span></Link>
          <p className="mb-4 text-[11px] uppercase tracking-[.2em] text-neon-gray">Administração</p>
          <nav aria-label="Administração" className="flex flex-wrap gap-2 lg:flex-col">
            {menu.map(([title, url]) => (
              <Link key={url} href={url} aria-current={active === url ? "page" : undefined}
                className={`rounded-xl border px-3 py-2 text-sm font-medium lg:px-4 lg:py-3 ${active === url ?
                  "border-neon-pink/50 bg-neon-gradient-soft text-white" : "border-white/10 text-zinc-300 hover:border-neon-pink/50"}`}>
                {title}
              </Link>
            ))}
          </nav>
          <Link href="/shop" className="mt-6 hidden px-4 text-sm text-neon-gray hover:text-white lg:block">← Voltar à loja</Link>
        </aside>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </main>
  );
}
