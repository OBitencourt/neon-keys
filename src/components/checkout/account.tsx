"use client";

import { createContext, type ReactNode } from "react";

export const CheckoutAccount = createContext({ id: "", email: "" });

export function CheckoutAccountProvider({ value, children }: {
  value: { id: string; email: string };
  children: ReactNode;
}) {
  return <CheckoutAccount.Provider value={value}>{children}</CheckoutAccount.Provider>;
}
