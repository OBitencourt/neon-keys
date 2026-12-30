import { create } from "zustand";
import { useState } from "react";
import { createJSONStorage, persist } from "zustand/middleware";
import type { Product } from "@/src/types/product";
import type { CartItem } from "@/src/types/cart";

import { MAX_PRODUCTS, quantityLimit, cartSignature } from "@/src/utils/availability";
import type { getCartProducts } from "@/src/lib/products";

type Products = Awaited<ReturnType<typeof getCartProducts>>;

interface CartState {
  items: CartItem[];
  hydrated: boolean;
  isOpen: boolean;
  setHydrated: () => void;
  openCart: () => void;
  closeCart: () => void;
  addItem: (product: Product, quantity?: number, open?: boolean | null) => Promise<boolean>;
  refreshProducts: (products: Products) => void;
  completePurchase: (signature: string) => void;
  removeItem: (productId: string) => void;
  updateQuantity: (productId: string, quantity: number) => Promise<void>;
  clearCart: () => void;
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      items: [],
      hydrated: false,
      isOpen: false,
      setHydrated: () => set({ hydrated: true }),
      openCart: () => set({ isOpen: true }),
      closeCart: () => set({ isOpen: false }),
      addItem: async (product, quantity = 1, open = true) => {
        const previous = get().items.find((item) => item.product.id === product.id);
        const total = (previous?.quantity ?? 0) + quantity;
        if (!Number.isSafeInteger(total) || total < quantity) return false;
        if (!Number.isSafeInteger(quantity) || quantity < 1 || total > quantityLimit(product) ||
            (!previous && get().items.length >= MAX_PRODUCTS)) return false;
        // A página pode estar aberta desde antes de outra compra da última chave.
        let fresh: Products[number] | undefined;
        try {
          const response = await fetch("/api/cart/availability", {
            method: "POST", cache: "no-store", signal: AbortSignal.timeout(10000),
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ids: [product.id], quantities: [total] }),
          });
          if (!response.ok) return false;
          fresh = (await response.json()).products[0];
        } catch { return false; }
        const { items } = get();
        const current = items.find(item => item.product.id === product.id);
        if (!fresh || fresh.id !== product.id || fresh.quantityAvailable !== true ||
            fresh.stockStatus !== "in_stock" || fresh.source !== "manual" ||
            current?.quantity !== previous?.quantity || (!current && items.length >= MAX_PRODUCTS)) return false;
        const next = { product: { ...product, ...fresh, originalPrice: fresh.originalPrice }, quantity: total };
        set({ items: current ? items.map((item) => item === current ? next : item) : [...items, next],
          isOpen: open ?? get().isOpen });
        return true;
      },
      refreshProducts: (products) => set(({ items }) => ({
        items: items.map(({ product, quantity }) => {
          const fresh = products.find((row) => row.id === product.id);
          return {
            quantity,
            product: fresh ? { ...product, ...fresh, originalPrice: fresh.originalPrice }
              : { ...product, quantityAvailable: false, stockStatus: "unknown" as const },
          };
        }),
      })),
      completePurchase: (signature) => {
        if (cartSignature(get().items) === signature) set({ items: [], isOpen: false });
      },
      removeItem: (id) =>
        set((state) => ({ items: state.items.filter((i) => i.product.id !== id) })),
      updateQuantity: async (id, quantity) => {
        const { items } = get();
        const line = items.find((item) => item.product.id === id);
        if (!line || !Number.isSafeInteger(quantity) || quantity < 1 ||
            (quantity > line.quantity && quantity > quantityLimit(line.product))) return;
        if (quantity > line.quantity) {
          // Aumentar também é adicionar. Conservar a quantidade anterior em caso de falha.
          const added = await get().addItem(line.product, quantity - line.quantity, null);
          if (!added) set(state => ({
            items: state.items.map(item => item === line ? { ...item, increaseFailed: true } : item),
          }));
          return;
        }
        set({ items: items.map((item) => item === line ? { product: item.product, quantity } : item) });
      },
      clearCart: () => set({ items: [] }),
    }),
    {
      name: "neonkeys-cart",
      storage: createJSONStorage(() => ({
        getItem(name) {
          try { return window.localStorage.getItem(name); } catch { return null; }
        },
        setItem(name, value) {
          try { window.localStorage.setItem(name, value); } catch { /* Carrinho em memória. */ }
        },
        removeItem(name) {
          try { window.localStorage.removeItem(name); } catch { /* Armazenamento indisponível. */ }
        },
      })),
      skipHydration: true, // evita erro de hydration no Next
      partialize: (state) => ({ items: state.items }), // só os itens vão para o localStorage
      // Nunca hidratar ações ou estado da interface a partir do armazenamento.
      merge: (saved, state) => {
        const stored = (saved as { items?: CartItem[] } | null)?.items;
        if (!Array.isArray(stored)) return state;
        const items = stored.filter((item) => typeof item?.product?.id === "string" &&
          typeof item.product.name === "string" && typeof item.product.platform === "string" &&
          Number.isFinite(item.product.price) && Number.isFinite(item.quantity));
        return { ...state, items };
      },
      onRehydrateStorage: (initial) => (state) => (state ?? initial).setHydrated(),
    },
  ),
);

export function usePurchase(product: Product) {
  const { items, hydrated, addItem } = useCartStore();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function add(quantity = 1, open = true) {
    if (busy) return false;
    setBusy(true);
    const success = await addItem(product, quantity, open);
    setMessage(success ? "" : "Could not add this quantity. Check availability.");
    setBusy(false);
    return success;
  }
  const existing = items.find((item) => item.product.id === product.id);
  const remaining = quantityLimit(product) - (existing?.quantity ?? 0);
  const full = !existing && items.length >= MAX_PRODUCTS;
  return { add, message, full, remaining: full ? 0 : Math.max(remaining, 0), hydrated: hydrated && !busy };
}

export function useCart() {
  const state = useCartStore();
  const itemCount = state.items.reduce((n, i) => n + i.quantity, 0);
  const subtotal =
    Math.round(
      state.items.reduce((sum, i) => sum + i.product.price * i.quantity, 0) * 100,
    ) / 100;
  return { ...state, itemCount, subtotal };
}
