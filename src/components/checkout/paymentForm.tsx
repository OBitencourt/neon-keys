"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AvailabilityNotice } from "@/src/components/cart/availabilityNotice";
import type { useAvailability } from "@/src/context/useAvailability";
import Link from "next/link";
import { confirmSelectedPayment, deferredOptions, paymentElementOptions } from "./paymentMethods";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js/pure";

const publicKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
const stripePromise = publicKey && /^pk_(test|live)_/.test(publicKey)
  ? loadStripe(publicKey).catch(() => null)
  : null;

type Price = { productId: string; unitSalePrice: number };
type Line = Price & { quantity: number };
type Props = {
  availability: ReturnType<typeof useAvailability>;
  onCompleted: () => void;
  storageKey: string;
  amount: number;
  lines: Line[];
  email: string;
  billing: { country: string; fullName: string; address: string; postalCode: string; city: string };
  onPricesChanged: (prices: Record<string, number>) => void;
  children: ReactNode;
};
type Waiting = "processing" | "requires_action" | "delivery_pending" | "closed";

type Result =
  | { state: "ready"; amount: number; items: Price[]; clientSecret: string; paymentMethodTypes: string[] }
  | { state: "pending" | "retryable" | "canceled" | "completed" | Waiting }
  | { state: "error"; message: string; noOrder: boolean };

async function requestPayment(attemptId: string, action: "start" | "status" | "cancel", lines?: Line[]): Promise<Result> {
  const response = await fetch("/api/checkout/payment-intent", {
    signal: AbortSignal.timeout(60000),
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action, attemptId, items: lines?.map(({ productId, quantity }) => ({ productId, quantity })),
    }),
  });
  const result = await response.json();
  if (response.status === 401) return { state: "error", message: expiredSession, noOrder: false };
  if (!response.ok) return { state: "error", message: result.error, noOrder: result.noOrder === true };
  return result;
}

export function PaymentForm(props: Props) {
  if (!stripePromise || !Number.isSafeInteger(props.amount) || props.amount <= 0) {
    return (
      <div>
        <fieldset disabled className="flex min-w-0 flex-col gap-4">{props.children}</fieldset>
        <AvailabilityNotice check={props.availability} details />
        <Link className="text-sm text-neon-pink underline" href="/cart">Return to cart</Link>
        <p role="status" className="text-sm text-neon-white">Payments are unavailable for this cart.</p>
      </div>
    );
  }
  return (
    <Elements stripe={stripePromise} options={deferredOptions(props.amount)}>
      <PaymentDetails {...props} />
    </Elements>
  );
}

const expiredSession = "Your session expired. Please sign in again.";
const uncertain = "Could not verify this attempt. Check its status before trying again.";

function PaymentDetails({ availability, onCompleted, storageKey, lines, amount, billing, email, onPricesChanged, children }: Props) {
  const stripe = useStripe();
  const elements = useElements();
  const selectedType = useRef<string | undefined>(undefined);
  const locked = useRef(false);
  const [reserved, setReserved] = useState(false);
  const retryStock = availability.retry;
  // Uma tentativa já reservada pode deter a última unidade. Só o servidor confirma esse estado.
  const blocked = !reserved && !availability.valid;
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [hasAttempt, setHasAttempt] = useState(false);
  const [message, setMessage] = useState("");
  const canSubmit = !busy && !waiting && !blocked && ready && stripe && elements && message !== expiredSession;

  const showState = useCallback((result: Result, attemptId: string) => {
    if (result.state === "error") return setMessage(result.message);
    setReserved(result.state !== "canceled" && result.state !== "closed");
    if (result.state === "completed") {
      if (localStorage.getItem(storageKey) === attemptId) localStorage.removeItem(storageKey);
      onCompleted();
    } else if (result.state === "delivery_pending") {
      setWaiting("delivery_pending");
      setMessage("Payment confirmed. Your keys are pending delivery. Do not pay again.");
    } else if (result.state === "closed") {
      setWaiting("closed");
      setMessage("This payment is closed. Contact support if you need help.");
    } else if (result.state === "requires_action") {
      setWaiting("requires_action");
      setMessage("Complete the authorization with your payment provider, then check the status here.");
    } else if (result.state === "processing") {
      setWaiting("processing");
      setMessage("Awaiting server confirmation. Do not pay again.");
    } else if (result.state === "retryable") {
      setWaiting(null);
      setMessage("Payment failed. Check your details or try another method on this order.");
    } else if (result.state === "canceled") {
      if (localStorage.getItem(storageKey) === attemptId) localStorage.removeItem(storageKey);
      setHasAttempt(false);
      setWaiting(null);
      retryStock();
      setMessage("Payment canceled or expired. You can start again.");
    } else {
      setWaiting(null);
      setMessage("Payment is pending. You can continue or cancel this attempt.");
    }
  }, [storageKey, onCompleted, retryStock]);

  useEffect(() => {
    let active = true;
    async function resume() {
      try {
        const id = localStorage.getItem(storageKey);
        if (!id || !active) return;
        const result = await requestPayment(id, "status");
        if (!active || (result.state === "error" && result.noOrder)) return;
        setHasAttempt(true);
        showState(result, id);
      } catch {
        if (active) {
          setHasAttempt(true);
          setMessage(uncertain);
        }
      } finally {
        if (active) setBusy(false);
      }
    }
    void stripePromise?.then((sdk) => {
      if (!sdk && active) setMessage("Payment form unavailable. Please reload.");
    });
    void Promise.resolve().then(resume);
    return () => { active = false; };
  }, [storageKey, showState]);

  // Consultas limitadas após o regresso ou enquanto a confirmação está pendente.
  useEffect(() => {
    if (waiting !== "processing" && waiting !== "delivery_pending" && waiting !== "requires_action") return;
    let active = true;
    const timers = [3000, 9000, 21000].map((delay) => setTimeout(async () => {
      if (locked.current) return;
      try {
        const id = localStorage.getItem(storageKey);
        if (!id) return;
        const result = await requestPayment(id, "status");
        if (active && !locked.current && result.state !== "error" && localStorage.getItem(storageKey) === id) {
          showState(result, id);
        }
      } catch {
        // O botão de consulta continua disponível mesmo sem rede.
      }
    }, delay));
    return () => {
      active = false;
      timers.forEach(clearTimeout);
    };
  }, [waiting, storageKey, showState]);

  async function run(action: "start" | "status" | "cancel") {
    if (locked.current || busy || (action === "start" && !canSubmit)) return;
    locked.current = true;
    setBusy(true);
    setMessage("");
    try {
      let selected: string | undefined;
      let selectionAtSubmit: string | undefined;
      if (action === "start") {
        if (!stripe || !elements || !ready || waiting || blocked) return;
        const submitted = await elements.submit();
        if (submitted.error) return setMessage("Check the payment details and try again.");
        selectionAtSubmit = selectedType.current;
        selected = submitted.selectedPaymentMethod || selectionAtSubmit;
        if (!selected) return setMessage("Select a payment method before continuing.");
      }
      let id = localStorage.getItem(storageKey);
      // Não iniciar outra tentativa se a reserva da página foi encerrada noutra aba.
      if (reserved && !id) return setMessage("This attempt changed. Reload your checkout.");
      if (!id) {
        if (action !== "start") return setMessage("Please reload your checkout.");
        id = crypto.randomUUID();
        localStorage.setItem(storageKey, id);
      }
      setHasAttempt(true);
      const result = await requestPayment(id, action, action === "start" ? lines : undefined);
      // Manter o UUID para uma repetição segura mesmo se outra aba iniciar a compra.
      if (action === "start" && result.state === "error" && result.noOrder) {
        setHasAttempt(false);
        setReserved(false);
        retryStock();
      }
      if (result.state !== "ready") return showState(result, id);
      setReserved(true);
      if (!stripe || !elements || action !== "start") return;
      const prices = Object.fromEntries(result.items.map((item) => [item.productId, item.unitSalePrice]));
      if (amount !== result.amount || lines.some((line) => prices[line.productId] !== line.unitSalePrice)) {
        onPricesChanged(prices);
        return setMessage("Prices have changed. Review the updated total before confirming again.");
      }

      if (selectionAtSubmit !== selectedType.current) {
        return setMessage("Payment method changed. Please confirm your selection again.");
      }
      const outcome = await confirmSelectedPayment(stripe, elements, result, selected, {
        return_url: window.location.origin + "/checkout",
        payment_method_data: {
          billing_details: {
            email, name: billing.fullName,
            address: {
              country: billing.country, postal_code: billing.postalCode,
              line1: billing.address, city: billing.city,
            },
          },
        },
      });
      if (outcome === "unavailable") {
        return setMessage("This method is unavailable for this payment. Choose another or cancel this attempt.");
      }
      setWaiting("processing");
      const current = await requestPayment(id, "status");
      showState(current, id);
      if (outcome === "invalid" && current.state === "pending") {
        setMessage("Payment or authentication failed. Check your details or try another method.");
      }
    } catch {
      setMessage(uncertain);
    } finally {
      setBusy(false);
      locked.current = false;
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run("start");
  }

  return (
    <form onSubmit={submit} className="min-w-0" aria-busy={busy}>
      <fieldset disabled={busy || !!waiting} className="flex min-w-0 flex-col gap-4">
        {children}
        <div className="bg-neon-gradient rounded-xl p-[1.5px]">
          <div className="rounded-xl bg-black p-5">
            <h2 className="flex items-center gap-2 mb-4 text-sm font-bold text-neon-white">
              <span className="w-5 h-5 rounded-full border border-neon-pink flex items-center justify-center text-xs text-neon-pink font-semibold">3</span>
              PAYMENT METHOD
            </h2>
            <PaymentElement
              options={paymentElementOptions}
              onChange={({ value }) => { selectedType.current = value.type; }}
              onReady={() => setReady(true)}
              onLoadError={() => { setReady(false); setMessage("Could not load the payment form. Please reload."); }}
            />
            <label className="flex items-start gap-2 mt-3 cursor-pointer">
              <input type="checkbox" required className="mt-0.5 accent-pink-600" />
              <span className="text-[9px] text-neon-gray leading-relaxed">
                I have read and agree to the{" "}
                <Link href="/terms" className="text-neon-pink hover:underline">Terms of Service</Link>{" "}
                and <Link href="/privacy" className="text-neon-pink hover:underline">Privacy Policy</Link>
              </span>
            </label>
            <button type="submit" disabled={!canSubmit}
              className="w-full mt-4 bg-neon-gradient text-neon-white font-medium text-sm tracking-wide rounded-md py-3 flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-opacity">
              {busy ? "PLEASE WAIT…" : waiting ? "AWAITING CONFIRMATION" : "COMPLETE PURCHASE"}
            </button>
          </div>
        </div>
      </fieldset>
      {!busy && !reserved && (blocked || availability.priceChanged) && (
        <div className="mt-3">
          <AvailabilityNotice check={availability} details />
          {blocked && <Link className="text-sm text-neon-pink underline" href="/cart">Return to cart</Link>}
        </div>
      )}
      <p role="status" className="mt-3 text-sm text-neon-white">{message}</p>
      {message === expiredSession && (
        <Link className="text-sm text-neon-pink" href="/login?redirect=/checkout">Sign in</Link>
      )}
      {hasAttempt && (
        <div className="mt-3 flex gap-4 text-sm text-neon-pink">
          <button type="button" disabled={busy} onClick={() => run("status")}>Check status</button>
          {(!waiting || waiting === "requires_action") && <button type="button" disabled={busy} onClick={() => run("cancel")}>Cancel attempt</button>}
        </div>
      )}
    </form>
  );
}
