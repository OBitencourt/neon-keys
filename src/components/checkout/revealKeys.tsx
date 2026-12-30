"use client";

import { useState } from "react";

type DeliveredItem = { name: string; keys: string[] };

export function RevealKeys({ orderId }: { orderId: string }) {
  const [items, setItems] = useState<DeliveredItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function toggle() {
    if (items.length) return setItems([]);
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch("/api/checkout/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId }),
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error();
      setItems((await response.json()).items);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="mt-3 text-neon-pink" onClick={toggle} disabled={busy}>
        {busy ? "Loading…" : items.length ? "Hide keys" : "Reveal keys"}
      </button>
      {failed && <p role="alert">Could not load your keys. Please try again.</p>}
      {items.map((item, index) => (
        <div key={index} className="mt-3">
          <p>{item.name}</p>
          {item.keys.map((value, unit) => <code key={unit} className="block break-all">{value}</code>)}
        </div>
      ))}
    </>
  );
}
