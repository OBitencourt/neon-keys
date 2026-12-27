"use client";

import { useCallback, useContext, useEffect, useState } from "react";
import { CheckoutAccount } from "@/src/components/checkout/account";
import { PaymentForm } from "@/src/components/checkout/paymentForm";
import type { CartItem } from "@/src/types/cart";
import { GameImage } from "@/src/components/gameImage";
import { useAvailability } from "@/src/context/useAvailability";
import { cartSignature } from "@/src/utils/availability";
import Link from "next/link";

import { useCart } from "@/src/context/cartContext";
import { formatPrice } from "@/src/utils/priceFunctions";

export default function CheckoutPage() {
  const { items, hydrated, completePurchase } = useCart();
  const [completed, setCompleted] = useState(false);
  const cartKey = cartSignature(items);
  const onCompleted = useCallback(() => {
    setCompleted(true);
    completePurchase(cartKey);
  }, [cartKey, completePurchase]);

  // O regresso da autenticação adicional nunca confirma o pagamento.
  useEffect(() => {
    if (new URLSearchParams(location.search).has("payment_intent_client_secret")) {
      history.replaceState(history.state, "", location.pathname);
    }
  }, []);

  if (!hydrated) return <main className="min-h-screen bg-black p-8 text-neon-white">Loading cart…</main>;

  if (completed) {
    return (
      <main className="min-h-screen bg-black p-8 text-center text-neon-white">
        <p role="status">Payment confirmed. Your keys are ready in My Games.</p>
        <Link className="mt-4 inline-block text-neon-pink" href="/profile/mygames">My Games</Link>
        <Link className="ml-4 text-sm" href="/shop">Start another purchase</Link>
      </main>
    );
  }

  if (items.length === 0) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-black px-6 text-center">
        <h1 className="text-3xl font-bold text-neon-white">Your cart is empty</h1>
        <p className="text-sm text-neon-gray">
          Add some games before checking out.
        </p>
        <Link
          href="/shop"
          className="rounded-lg bg-neon-gradient px-6 py-3 text-sm font-bold text-neon-white transition-opacity hover:opacity-90"
        >
          BROWSE GAMES
        </Link>
      </main>
    );
  }

  return <CheckoutCart key={cartKey} items={items} cartKey={cartKey} onCompleted={onCompleted} />;
}

function CheckoutCart({ items, cartKey, onCompleted }: {
  items: CartItem[]; cartKey: string; onCompleted: () => void;
}) {
  const availability = useAvailability();
  const account = useContext(CheckoutAccount);
  const [email, setEmail] = useState(account.email);
  const [billing, setBilling] = useState({
    country: "PT", fullName: "", postalCode: "", address: "", city: "",
  });
  const [prices, setPrices] = useState<Record<string, number>>({});
  const lines = items.map(({ product, quantity }) => ({
    productId: product.id,
    quantity,
    unitSalePrice: prices[product.id] ?? Math.round(product.price * 100),
  }));
  const total = lines.reduce((sum, line) => sum + line.unitSalePrice * line.quantity, 0);
  const subtotal = items.reduce((sum, { product, quantity }, i) => {
    const original = Math.round((product.originalPrice ?? 0) * 100);
    return sum + Math.max(original, lines[i].unitSalePrice) * quantity;
  }, 0);

  function updateBilling(field: keyof typeof billing, value: string) {
    setBilling((prev) => ({ ...prev, [field]: value }));
  }

  return (
    <main className="min-h-screen bg-black px-6 py-8 lg:px-8">
      <div className="max-w-380 mx-auto mb-2 text-sm">
        <div className="flex items-center gap-2 text-neon-gray">
          <Link
            href="/"
            className="hover:text-neon-white transition-colors"
          >
            Home
          </Link>

          <span>›</span>

          <Link
            href="/cart"
            className="hover:text-neon-white transition-colors"
          >
            Cart
          </Link>

          <span>›</span>

          <span className="text-neon-pink">
            Checkout
          </span>
        </div>
      </div>

      {/* Header */}
      <div className="max-w-380 mx-auto mb-8">
        <h1 className="text-4xl font-bold text-neon-white">
          CHECKOUT
        </h1>

        {process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.startsWith("pk_test_") && <p className="mt-1 text-sm text-neon-gray">
          Test mode · Only synthetic keys are available.
        </p>}
      </div>

      <div className="max-w-380 mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-8 items-start">
        <PaymentForm
          storageKey={`neonkeys:checkout:${account.id}:${cartKey}`}
          availability={availability}
          onCompleted={onCompleted}
          lines={lines}
          amount={total}
          email={email}
          billing={billing}
          onPricesChanged={setPrices}
        >

          <div className="bg-neon-gradient rounded-xl p-[1.5px]">
            <div className="rounded-xl bg-black overflow-hidden">

              <section className="p-5">
                <CheckoutSectionTitle
                  number="1"
                  title="CONTACT INFORMATION"
                />

                <label className="block text-xs text-neon-white mb-1.5">
                  Email address
                </label>

                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full bg-black border border-neon-gray rounded-lg px-3 py-2.5 text-sm text-neon-white placeholder:text-neon-gray outline-none focus:border-neon-pink transition-colors"
                />

              </section>

              <div className="h-px bg-neon-gradient" />

              <section className="p-5">
                <CheckoutSectionTitle
                  number="2"
                  title="BILLING INFORMATION"
                />

                <div className="flex flex-col gap-4">

                  <div>
                    <label className="block text-xs text-neon-white mb-1.5">
                      Country/Region
                    </label>

                    <div className="relative">
                      <select
                        value={billing.country}
                        onChange={(e) =>
                          updateBilling("country", e.target.value)
                        }
                        className="appearance-none w-full bg-black border border-neon-gray rounded-lg px-3 py-2.5 text-sm text-neon-white outline-none focus:border-neon-pink transition-colors"
                      >
                        <option value="PT">
                          Portugal
                        </option>

                        <option value="BR">
                          Brazil
                        </option>

                        <option value="ES">
                          Spain
                        </option>
                      </select>

                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-neon-gray">
                        ˅
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

                    <CheckoutInput
                      label="Full Name"
                      placeholder="Paulo Moises"
                      value={billing.fullName}
                      onChange={(value) =>
                        updateBilling("fullName", value)
                      }
                    />

                    <CheckoutInput
                      label="Postal Code"
                      placeholder="123-456"
                      value={billing.postalCode}
                      onChange={(value) =>
                        updateBilling("postalCode", value)
                      }
                    />

                    <CheckoutInput
                      label="Address"
                      placeholder="Address"
                      value={billing.address}
                      onChange={(value) =>
                        updateBilling("address", value)
                      }
                    />

                    <CheckoutInput
                      label="City"
                      placeholder="City"
                      value={billing.city}
                      onChange={(value) =>
                        updateBilling("city", value)
                      }
                    />

                  </div>
                </div>
              </section>
            </div>
          </div>

        </PaymentForm>

        <aside className="bg-neon-gradient rounded-xl p-[1.5px]">
          <div className="rounded-xl bg-black p-5">

            <h2 className="text-neon-white text-lg font-bold mb-6">
              ORDER SUMMARY
            </h2>

            {/* Products */}
            <div className="flex flex-col gap-4">
              {items.map(({ product, quantity }, index) => (
                <div
                  key={product.id}
                  className="flex items-center gap-3"
                >
                  {/* Image placeholder */}
                  <div className="relative shrink-0 w-20 h-20 rounded-xl overflow-hidden bg-neon-gray/20 border border-neon-gray flex items-center justify-center">
                    {product.image && <GameImage src={product.image} alt="" fill sizes="80px" className="object-cover" />}
                  </div>

                  {/* Product info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 text-sm font-semibold text-neon-white wrap-anywhere">
                        {product.name}
                      </p>

                      <span className="text-sm font-semibold text-neon-white whitespace-nowrap">
                        {formatPrice(lines[index].unitSalePrice * quantity / 100)}
                      </span>
                    </div>

                    <p className="mt-1 text-xs text-neon-gray font-semibold">
                      {quantity} × {product.platform} · {product.region}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* Coupon */}
            <div className="border-t border-neon-gray/30 mt-5 pt-4">
              <p className="text-md text-neon-white mb-2">
                Coupons are currently unavailable.
              </p>

              <div className="flex gap-2">
                <input
                  type="text"
                  disabled
                  placeholder="Enter a Coupon code..."
                  className="min-w-0 flex-1 bg-black border border-neon-gray rounded-lg px-3 py-2 text-sm text-neon-white placeholder:text-neon-gray outline-none focus:border-neon-pink transition-colors"
                />

                <button
                  type="button"
                  disabled
                  className="bg-neon-gradient py-0.5 px-1 rounded-md shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="block bg-black text-neon-white text-xs font-semibold rounded-sm px-4 py-2 hover:bg-neon-white/5 transition-colors">
                    APPLY
                  </span>
                </button>
              </div>
            </div>

            {/* Prices */}
            <div className="border-t border-neon-gray/30 mt-4 pt-4 flex flex-col gap-2">
              <div className="flex justify-between text-md text-neon-white">
                <span>Subtotal</span>

                <span>
                  {formatPrice(subtotal / 100)}
                </span>
              </div>

              <div className="flex justify-between text-md font-medium text-neon-green">
                <span>Discount</span>

                <span>
                  -{formatPrice((subtotal - total) / 100)}
                </span>
              </div>
            </div>

            {/* Total */}
            <div className="border-t border-neon-gray/30 mt-4 pt-4 flex items-center justify-between">
              <span className="text-2xl font-bold text-neon-white">
                Total
              </span>

              <span className="text-2xl font-semibold text-neon-white">
                {formatPrice(total / 100)}
              </span>
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}


/* -------------------------------- */
/* Reusable components              */
/* -------------------------------- */

function CheckoutSectionTitle({
  number,
  title,
}: {
  number: string;
  title: string;
}) {
  return (
    <div className="flex items-center gap-2 mb-4">
      <span className="w-5 h-5 shrink-0 rounded-full border border-neon-pink flex items-center justify-center text-xs text-neon-pink font-semibold">
        {number}
      </span>

      <h2 className="text-sm font-bold text-neon-white">
        {title}
      </h2>
    </div>
  );
}


function CheckoutInput({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label className="block text-xs text-neon-white mb-1.5">
        {label}
      </label>

      <input
        type="text"
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-black border border-neon-gray rounded-lg px-3 py-2.5 text-xs text-neon-white placeholder:text-neon-gray outline-none focus:border-neon-pink transition-colors"
      />
    </div>
  );
}
