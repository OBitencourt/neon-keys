import type { GameGenre, Product } from "../types/product";
import { getDiscountPercent } from "./priceFunctions";

export function shopPage(results: Product[], page: number) {
  const size = 24;
  const pages = Math.max(1, Math.ceil(results.length / size));
  const current = Math.min(pages, Math.max(1, page));
  return { current, pages, rows: results.slice((current - 1) * size, current * size) };
}

export interface ShopFilterState {
  category: string;
  genres: GameGenre[];
  platforms: string[];
  priceRange: [number, number];
}

function counts<T extends string>(labels: T[]) {
  const values = new Map<T, number>();
  for (const label of labels) values.set(label, (values.get(label) ?? 0) + 1);
  return Array.from(values, ([label, count]) => ({ label, count }));
}

export function shopOptions(products: Product[]) {
  const platformOptions = counts(products.map((product) => product.platform));
  const genreOptions = counts(products.map((product) => product.genre));
  const categoryOptions = [
    { label: "All Products", count: products.length },
    ...platformOptions.map(({ label, count }) => ({
      label: label.endsWith(" Games") ? label : label + " Games", count,
    })),
  ];
  const maximum = products.reduce((max, product) => Math.max(max, Math.ceil(product.price)), 1);
  return { categoryOptions, genreOptions, platformOptions, maximum };
}

export function initialFilters(maximum: number, genre?: string, platform?: string): ShopFilterState {
  return {
    category: "All Products",
    genres: genre ? [genre as GameGenre] : [],
    platforms: platform ? [platform] : [],
    priceRange: [0, maximum],
  };
}

export function shopResults(products: Product[], filters: ShopFilterState, sort: string, search: string) {
  const query = search.trim().toLowerCase();
  const result = products.filter((p) => {
    const category = p.platform.endsWith(" Games") ? p.platform : p.platform + " Games";
    return (filters.category === "All Products" || filters.category === category) &&
      (!filters.genres.length || filters.genres.includes(p.genre)) &&
      (!filters.platforms.length || filters.platforms.includes(p.platform)) &&
      p.price >= filters.priceRange[0] && p.price <= filters.priceRange[1] &&
      p.name.toLowerCase().includes(query);
  });
  const discount = (p: Product) => getDiscountPercent(p.price, p.originalPrice) ?? 0;
  switch (sort) {
    case "price-asc": return result.sort((a, b) => a.price - b.price);
    case "price-desc": return result.sort((a, b) => b.price - a.price);
    case "name-asc": return result.sort((a, b) => a.name.localeCompare(b.name));
    case "discount": return result.sort((a, b) => discount(b) - discount(a));
    default: return result;
  }
}
