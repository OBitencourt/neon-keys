export function formatPrice(value: number) {
  return new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: "EUR",
  }).format(value);
}

export function getDiscountPercent(price: number, originalPrice?: number) {

  if (!Number.isFinite(price) || price <= 0 || !originalPrice ||
      !Number.isFinite(originalPrice) || originalPrice <= price) return null;
  const percent = Math.round(100 - (price / originalPrice) * 100);
  return percent > 0 && percent < 100 ? percent : null;
}
