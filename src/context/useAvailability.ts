"use client";

import { useCallback, useEffect, useState } from "react";
import { useCartStore } from "./cartContext";
import { cartSignature, MAX_PRODUCTS, stockIssue } from "@/src/utils/availability";

// Cada resposta só é válida para a composição e quantidades que foram consultadas.
export function useAvailability() {
  const { items, hydrated, refreshProducts } = useCartStore();
  const signature = cartSignature(items);
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision((value) => value + 1), []);
  const [result, setResult] = useState<{ key: string; failed: boolean; priceChanged?: boolean }>();
  const tooMany = items.length > MAX_PRODUCTS;
  const key = !tooMany && hydrated && signature ? revision + ":" + signature : "";

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    let active = true;
    async function check() {
      try {
        const lines = useCartStore.getState().items;
        const response = await fetch("/api/cart/availability", {
          method: "POST", cache: "no-store", signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: lines.map(i => i.product.id), quantities: lines.map(i => i.quantity) }),
        });
        if (!response.ok) throw new Error();
        const { products } = await response.json();
        if (!Array.isArray(products)) throw new Error();
        if (!active) return;
        const current = useCartStore.getState().items;
        if (cartSignature(current) !== signature) return;
        const priceChanged = current.some(({ product }) =>
          products.some((row) => row.id === product.id && row.price !== product.price));
        refreshProducts(products);
        setResult({ key, failed: false, priceChanged });
      } catch {
        if (active) setResult({ key, failed: true });
      } finally {
        clearTimeout(timeout);
      }
    }
    void check();
    window.addEventListener("focus", retry);
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
      window.removeEventListener("focus", retry);
    };
  }, [key, signature, retry, refreshProducts]);

  const loading = !hydrated || (!!key && result?.key !== key);
  const failed = !!key && result?.key === key && result.failed;
  const checked = !!key && !loading && !failed;
  const issues = checked ? items.flatMap((item) => {
    const message = stockIssue(item);
    return message ? [item.product.name + ": " + message] : [];
  }) : [];
  if (tooMany) issues.push(`Choose up to ${MAX_PRODUCTS} different products.`);
  return { loading, failed, checked, retry, issues, priceChanged: checked && result?.priceChanged,
    valid: checked && !issues.length };
}
