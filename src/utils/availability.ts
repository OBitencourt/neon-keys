import type { Product } from "@/src/types/product";
import type { CartItem } from "@/src/types/cart";

export const MAX_QUANTITY = 10;
export const MAX_PRODUCTS = 20;

export function purchasable(product: Product) {
  return product.source === "manual" && product.stockStatus === "in_stock";
}

export function stockLabel(product: Product) {
  return purchasable(product) ? "" : "Out of stock";
}

export function quantityLimit(product: Product) {
  return purchasable(product) && product.quantityAvailable !== false ? MAX_QUANTITY : 0;
}

export function stockIssue({ product, quantity }: CartItem) {
  const stock = purchasable(product);
  if (!Number.isSafeInteger(quantity) || quantity < 1) return "Invalid quantity. Remove this item.";
  if (product.stockStatus === "unknown") return `Product unavailable. You requested ${quantity}.`;
  if (!stock) return `Out of stock. You requested ${quantity}.`;
  if (product.quantityAvailable === false) return "Insufficient stock. Reduce the quantity.";
  if (quantity > MAX_QUANTITY) return `Limit of ${MAX_QUANTITY} units per order.`;
  return "";
}

export function cartSignature(items: CartItem[]) {
  return items.map(({ product, quantity }) => `${product.id}:${quantity}`).sort().join(",");
}
