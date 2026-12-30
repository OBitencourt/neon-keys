import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { auth } from "@/src/lib/auth";
import { CheckoutAccountProvider } from "@/src/components/checkout/account";

export default async function CheckoutLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session) {
    redirect("/login?redirect=/checkout");
  }

  return (
    <CheckoutAccountProvider value={{ id: session.user.id, email: session.user.email }}>
      {children}
    </CheckoutAccountProvider>
  );
}
