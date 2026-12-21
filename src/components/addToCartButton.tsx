"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { usePurchase } from "@/src/context/cartContext";
import { stockLabel, purchasable } from "@/src/utils/availability";
import type { Product } from "@/src/types/product";

export default function AddToCartButton({ product }: { product: Product }) {
  const { addItem, hydrated, remaining, full } = usePurchase(product);
  const [selected, setSelected] = useState(1);
  const router = useRouter();
  const quantity = Math.min(selected, remaining);
  const disabled = !hydrated || !quantity;
  const step = "px-3 py-1.5 text-white disabled:opacity-40";
  const button = "flex-1 rounded-xl py-3 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed sm:text-base";

  return (
    <>
      <div className="flex items-center gap-4">
        <div className="bg-neon-gradient rounded-lg p-0.5">
          <div className="bg-zinc-950 rounded-md">
            <button type="button" className={step} disabled={quantity <= 1} aria-label="Decrease quantity"
              onClick={() => setSelected(quantity - 1)}>−</button>
            <span className="px-3 text-sm font-semibold">{quantity}</span>
            <button type="button" className={step} disabled={!hydrated || quantity >= remaining} aria-label="Increase quantity"
              onClick={() => setSelected(quantity + 1)}>+</button>
          </div>
        </div>
        <span className="text-sm text-neon-gray" role="status">
          {stockLabel(product)}
          {full ? " · Bag full" : !remaining && purchasable(product) > 0 ? " · Bag limit reached" : ""}
        </span>
      </div>
      <div className="flex gap-3 sm:gap-4">
        <button type="button" disabled={disabled} className={button + " bg-neon-gradient"}
          onClick={() => addItem(product, quantity)}>ADD TO BAG</button>
        <button type="button" disabled={disabled} className={button + " border border-neon-pink text-neon-pink"}
          onClick={() => {
            if (addItem(product, quantity, false)) router.push("/checkout");
          }}>BUY NOW</button>
      </div>
    </>
  );
}
