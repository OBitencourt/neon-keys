import type { Order, OrderStatus } from "@/src/types/order";

export function filterOrders(
  orders: Order[], search: string, status: OrderStatus | "all", period: string, now: number,
) {
  const query = search.trim().toLowerCase().replace(/^#/, "");
  const days = period === "7d" ? 7 : period === "30d" ? 30 : period === "90d" ? 90 : 0;
  const since = days ? now - days * 86_400_000 : 0;
  return orders.filter((order) =>
    order.createdAt >= since &&
    (status === "all" || order.status === status) &&
    (order.id.includes(query) || order.items.some((item) => item.name.toLowerCase().includes(query))),
  );
}
