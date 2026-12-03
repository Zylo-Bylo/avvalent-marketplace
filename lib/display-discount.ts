// Product/variant markdown only. Coupons and order-level promotions are separate.
// Never advertise a saved product-level percentage for different variant amounts.
export function getDisplayDiscountPercent(price: number, mrp?: number | null): number {
  if (!Number.isFinite(price) || price < 0 || typeof mrp !== 'number' ||
      !Number.isFinite(mrp) || mrp <= 0 || price >= mrp) return 0;
  return Math.round(((mrp - price) / mrp) * 100);
}
