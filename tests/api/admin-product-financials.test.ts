import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  role: 'ADMIN', authorized: true,
  user: { findUnique: vi.fn() },
  product: { findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  ensureInventory: vi.fn(), adjustStock: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({ prisma: { user: state.user, product: state.product } }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'synthetic' }) }) }));
vi.mock('@/lib/auth', () => ({ verifyToken: () => ({ userId: 'synthetic-admin' }) }));
vi.mock('@/lib/admin-auth', () => ({ requireAdminUser: async () => state.authorized ? { id: 'synthetic-admin' } : null }));
vi.mock('@/lib/inventory', () => ({ ensureProductInventory: state.ensureInventory, adjustProductStock: state.adjustStock }));

import { PUT } from '@/app/api/products/[id]/route';
import { GET } from '@/app/api/products/route';
import { adminProductFinancialPatch, formatSavedAmount } from '@/lib/admin-product-financials';

const stored = {
  id: 'synthetic-product', vendorId: 'synthetic-vendor', categoryId: null, subcategoryId: null,
  price: 290, sellingPrice: 290, finalCustomerPrice: 290, vendorPrice: 220, vendorPayout: 220,
  mrp: 720, packagingCharge: 8, shippingCharge: 40, codCharge: 0,
  platformCommissionPercent: 10, platformCommissionAmount: 22, discountPercent: 59.7,
  discountAmount: 430, inventory: 13, priceApproved: false,
};
beforeEach(() => {
  vi.clearAllMocks();
  state.role = 'ADMIN';
  state.authorized = true;
  state.user.findUnique.mockImplementation(async () => ({ id: 'synthetic-admin', role: state.role, vendorProfile: { id: 'synthetic-vendor', status: 'APPROVED' } }));
  state.product.findUnique.mockResolvedValue({ ...stored });
  state.product.update.mockImplementation(async ({ data }) => ({ ...stored, ...data }));
  state.product.findMany.mockResolvedValue([]);
  state.product.count.mockResolvedValue(0);
});
const save = (data: unknown) => PUT(new Request('http://localhost/api/products/synthetic-product', {
  method: 'PUT', body: JSON.stringify(data), headers: { 'content-type': 'application/json' },
}), { params: Promise.resolve({ id: stored.id }) });

it('retains every stored amount and approval on an unchanged Admin Save', async () => {
  const response = await save({});
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(stored);
  expect(state.product.update.mock.calls[0][0].data).toEqual({});
  expect(state.ensureInventory).not.toHaveBeenCalled();
  expect(state.adjustStock).not.toHaveBeenCalled();
});

it.each([
  ['vendorPrice', 225], ['vendorPayout', 0], ['shippingCharge', 0], ['packagingCharge', 9],
])('updates only explicit stored %s, retaining other amounts', async (field, amount) => {
  const response = await save({ [field]: String(amount) });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ...stored, [field]: amount });
  expect(state.product.update.mock.calls[0][0].data).toEqual({ [field]: amount });
});

it('updates only the existing customer-price aliases on an explicit customer-price edit', async () => {
  const response = await save({ price: '300' });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ...stored, price: 300, sellingPrice: 300, finalCustomerPrice: 300 });
});

it('preserves nullable legacy fields and distinguishes explicit clearing from zero', async () => {
  state.product.findUnique.mockResolvedValue({ ...stored, vendorPrice: null, vendorPayout: null });
  expect(adminProductFinancialPatch({})).toEqual({});
  expect(adminProductFinancialPatch({ vendorPrice: '', vendorPayout: 0 })).toEqual({ vendorPrice: null, vendorPayout: 0 });
  expect(formatSavedAmount(null)).toBe('Not available');
  expect(formatSavedAmount(undefined)).toBe('Not available');
  expect(formatSavedAmount(0)).toBe('Rs. 0');
});

it.each([-1, 'not-a-number', true, ' ', null])('rejects an invalid required delivery amount %s without writing', async value => {
  expect((await save({ shippingCharge: value })).status).toBe(400);
  expect(state.product.update).not.toHaveBeenCalled();
});

it('retains Vendor pricing behavior and ignores a direct saved-payout override from a Vendor', async () => {
  state.role = 'VENDOR';
  const response = await save({ vendorPayout: 999 });
  expect(response.status).toBe(200);
  expect((await response.json()).vendorPayout).toBe(220);
  expect(state.product.update.mock.calls[0][0].data).toEqual({});
});

it('requires Admin authorization before selecting private financial fields', async () => {
  state.authorized = false;
  const response = await GET(new NextRequest('http://localhost/api/products?includeFinancials=true'));
  expect(response.status).toBe(403);
  expect(state.product.findMany).not.toHaveBeenCalled();
});

it('returns stored Admin financial fields with private, non-cacheable responses', async () => {
  const response = await GET(new NextRequest('http://localhost/api/products?includeFinancials=true'));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(state.product.findMany.mock.calls[0][0].select).toMatchObject({ description: true, vendorPrice: true, vendorPayout: true, shippingCharge: true });
});

it('keeps the public projection free of private financial fields', async () => {
  expect((await GET(new NextRequest('http://localhost/api/products'))).status).toBe(200);
  const select = state.product.findMany.mock.calls[0][0].select;
  expect(select).not.toHaveProperty('vendorPrice');
  expect(select).not.toHaveProperty('vendorPayout');
});
