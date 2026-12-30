export const statusLabels = {
  completed: "Completed",
  pending: "Pending",
  retryable: "Payment unsuccessful",
  processing: "Processing",
  paid: "Paid · Awaiting delivery",
  canceled: "Canceled",
  failed: "Failed",
  refunded: "Refunded",
};

export type OrderStatus = keyof typeof statusLabels;

export type Order = {
  id: string;
  createdAt: number;
  items: { name: string; platform: string; quantity: number; unitSalePrice: number }[];
  total: number;
  status: OrderStatus;
};
