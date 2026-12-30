import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/src/lib/auth";
import { connectDB } from "@/src/lib/mongodb";
import { orderHistory } from "@/src/lib/payments/history";
import { OrderHistory } from "@/src/components/orders/orderHistory";

export default async function OrdersPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user.id) redirect("/login");

  await connectDB();
  const orders = await orderHistory(session.user.id);
  return <OrderHistory orders={orders} />;
}
