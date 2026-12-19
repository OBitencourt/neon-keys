import type { ConfirmPaymentData, Stripe, StripeElements, StripeElementsOptionsMode, StripePaymentElementOptions } from "@stripe/stripe-js";

// Omitir listas de métodos para usar a configuração dinâmica da mesma conta.
export function deferredOptions(amount: number): StripeElementsOptionsMode {
  return {
    mode: "payment", amount, currency: "eur",
    appearance: {
      theme: "night",
      variables: { colorPrimary: "#f90ba3", colorBackground: "#000000", colorText: "#ffffff" },
    },
  };
}

export const paymentElementOptions: StripePaymentElementOptions = {
  fields: {
    billingDetails: {
      name: "never", email: "never", phone: "auto",
      address: { country: "never", postalCode: "never", city: "never", line1: "never" },
    },
  },
};

export async function confirmSelectedPayment(
  stripe: Stripe,
  elements: StripeElements,
  intent: { paymentMethodTypes: string[]; clientSecret: string },
  selected: string | undefined,
  confirmParams: ConfirmPaymentData,
) {
  // Apple Pay e Google Pay usam o tipo card no PaymentIntent.
  const type = selected === "apple_pay" || selected === "google_pay" ? "card" : selected;
  if (!type || !intent.paymentMethodTypes?.includes(type)) return "unavailable";

  const { error } = await stripe.confirmPayment({
    elements,
    clientSecret: intent.clientSecret,
    confirmParams,
    redirect: "if_required",
  });
  if (!error) return "check_status";
  return error.type === "card_error" || error.type === "validation_error" ? "invalid" : "uncertain";
}
