"use client";

import { useEffect, useMemo, useState } from "react";
import ShopBanner from "@/src/components/shop/shopbanner";
import ShopFilters from "@/src/components/shop/shopFilters";
import ProductCard from "@/src/components/productcard";
import type { Product } from "@/src/types/product";
import { initialFilters, shopOptions, shopPage, shopResults } from "@/src/utils/shopfilters";
import Link from "next/link";

const sortOptions = [
  { value: "newest", label: "Newest" },
  { value: "discount", label: "Biggest discount" },
  { value: "price-asc", label: "Price: low to high" },
  { value: "price-desc", label: "Price: high to low" },
  { value: "name-asc", label: "Name: A to Z" },
];

export default function ShopClient({ products, search, genre, platform, sort }: {
  products: Product[]; search: string; genre?: string; platform?: string; sort?: string;
}) {
  const options = useMemo(() => shopOptions(products), [products]);
  const [filters, setFilters] = useState(() => initialFilters(options.maximum, genre, platform));
  const [sortBy, setSortBy] = useState(sort === "discount" ? sort : "newest");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState(1);
  const filteredProducts = useMemo(
    () => shopResults(products, filters, sortBy, search),
    [products, filters, sortBy, search],
  );

  const { current, pages, rows } = shopPage(filteredProducts, page);
  function navigate(next: number) {
    setPage(next);
    document.getElementById("shop-results")?.scrollIntoView({ block: "start" });
  }

  // Trava o scroll enquanto o modal de filtros está aberto
  useEffect(() => {
    if (!filtersOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFiltersOpen(false);
    };
    const desktop = window.matchMedia("(min-width: 768px)");
    const close = () => setFiltersOpen(false);
    desktop.addEventListener("change", close);
    window.addEventListener("keydown", dismiss);
    return () => {
      document.body.style.overflow = previous;
      desktop.removeEventListener("change", close);
      window.removeEventListener("keydown", dismiss);
    };
  }, [filtersOpen]);

  return (
    <div className="bg-black min-h-screen">
      <ShopBanner />

      <div className="px-4 pb-16 sm:px-8 md:px-6 lg:px-12 2xl:px-36 max-w-420 mx-auto flex flex-col md:flex-row gap-6 md:gap-8 items-start">
        <div
          onClick={() => setFiltersOpen(false)}
          className={`${
            filtersOpen
              ? "fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
              : "hidden"
          } md:contents md:z-auto md:bg-transparent md:p-0`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative mx-auto w-full max-w-sm max-h-[85vh] overflow-y-auto md:contents md:max-h-none"
          >
            {/* Botão de fechar — apenas mobile */}
            <button
              type="button"
              onClick={() => setFiltersOpen(false)}
              aria-label="Fechar filtros"
              className="absolute right-0.5 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-neon-gradient text-lg font-bold text-neon-white shadow-lg md:hidden"
            >
              ×
            </button>

            <ShopFilters options={options} filters={filters} onChange={value => { setFilters(value); setPage(1); }} />
          </div>
        </div>

        <div id="shop-results" className="w-full min-w-0 flex-1 scroll-mt-24">
          {/* Contagem de resultados + ordenação */}
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-end text-neon-gray">
              Showing {filteredProducts.length} of{" "}
              {products.length} results
            </p>

            <div className="self-end rounded-lg bg-neon-gradient p-0.5 sm:self-auto">
              <select
                aria-label="Sort products"
                value={sortBy}
                onChange={(e) => { setSortBy(e.target.value); setPage(1); }}
                className="cursor-pointer appearance-none rounded-lg bg-black px-3 py-2 text-sm text-neon-white outline-none sm:px-4 sm:text-md"
              >
                {sortOptions.map((opt) => (
                  <option
                    key={opt.value}
                    value={opt.value}
                    className="bg-black"
                  >
                    Sort by: {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {search && <p className="mb-4 wrap-anywhere text-neon-white">Results for “{search}”</p>}
          {(!filteredProducts.length || search) && (
            <p role="status" className="mb-5 text-neon-gray">
              {!filteredProducts.length && "No games match your search or filters. "}
              {search || genre || platform ? <Link className="text-neon-pink" href="/shop">Show all games</Link> :
                <button className="text-neon-pink" onClick={() => setFilters(initialFilters(options.maximum))}>Reset filters</button>}
            </p>
          )}
          <div className="grid grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-3 2xl:grid-cols-4 lg:gap-7">
            {rows.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
              />
            ))}
          </div>
          {pages > 1 && (
            <nav aria-label="Product pages" className="mt-8 flex justify-center gap-6 text-sm text-neon-white">
              <button disabled={current === 1} className="disabled:opacity-40" onClick={() => navigate(current - 1)}>Previous</button>
              <span aria-live="polite">{current} / {pages}</span>
              <button disabled={current === pages} className="disabled:opacity-40" onClick={() => navigate(current + 1)}>Next</button>
            </nav>
          )}
        </div>
      </div>

      {/* Botão flutuante de filtros — apenas mobile */}
      <button
        type="button"
        onClick={() => setFiltersOpen(true)}
        className="fixed bottom-6 right-6 z-40 flex items-center gap-2 rounded-full bg-neon-gradient px-5 py-3 text-sm font-semibold text-neon-white shadow-[0_0_20px_rgba(249,11,163,0.5)] md:hidden"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className="h-4 w-4"
        >
          <path
            d="M4 6h16M7 12h10M10 18h4"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>

        Filters
      </button>
    </div>
  );
}
