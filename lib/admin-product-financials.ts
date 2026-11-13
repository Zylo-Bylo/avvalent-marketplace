import { formatRupees } from './pricing';

export const adminProductFinancialSelect = {
  vendorPrice: true,
  vendorPayout: true,
  sellingPrice: true,
  finalCustomerPrice: true,
  discountAmount: true,
  platformCommissionPercent: true,
  platformCommissionAmount: true,
  packagingCharge: true,
  shippingCharge: true,
  codCharge: true,
  weightGrams: true,
  packageSize: true,
  fragile: true,
} as const;

export function formatSavedAmount(value: number | string | null | undefined) {
  return value === null || value === undefined || value === ''
    ? 'Not available'
    : formatRupees(value);
}

// Admin corrections preserve other stored amounts, including legacy NULLs.
// Vendor creation/editing continues to use calculateMarketplacePricing.
export function adminProductFinancialPatch(input: Record<string, unknown>) {
  const patch: Record<string, number | string | boolean | null> = {};
  const numericFields = [
    'price', 'mrp', 'vendorPrice', 'vendorPayout', 'sellingPrice', 'finalCustomerPrice',
    'discountPercent', 'discountAmount', 'platformCommissionPercent',
    'platformCommissionAmount', 'packagingCharge', 'shippingCharge', 'codCharge', 'weightGrams',
  ];
  for (const field of numericFields) {
    const value = input[field];
    if (value === undefined) continue;
    if (value === null || value === '') {
      if (field === 'price') throw new RangeError('Customer Price is required.');
      if (!['mrp', 'vendorPrice', 'vendorPayout', 'sellingPrice', 'finalCustomerPrice', 'weightGrams'].includes(field)) {
        throw new RangeError(`${field} cannot be cleared.`);
      }
      patch[field] = null;
      continue;
    }
    if (!['number', 'string'].includes(typeof value) ||
        typeof value === 'string' && !value.trim() ||
        !Number.isFinite(Number(value)) || Number(value) < 0) {
      throw new RangeError(`Invalid amount for ${field}.`);
    }
    patch[field] = Number(value);
  }
  // These three columns represent the same customer selling amount in the
  // existing calculator. Synchronize them only on an explicit price edit.
  if (input.price !== undefined) {
    patch.sellingPrice = patch.price;
    patch.finalCustomerPrice = patch.price;
  }
  if (input.packageSize !== undefined) {
    if (input.packageSize !== null && typeof input.packageSize !== 'string') {
      throw new RangeError('Invalid package size.');
    }
    patch.packageSize = input.packageSize || null;
  }
  if (input.fragile !== undefined) {
    if (typeof input.fragile !== 'boolean') {
      throw new RangeError('Invalid fragile value.');
    }
    patch.fragile = input.fragile;
  }
  return patch;
}
