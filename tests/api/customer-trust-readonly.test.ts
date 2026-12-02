import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ session: vi.fn(), order: vi.fn(), snapshot: vi.fn() }));
vi.mock('@/lib/session-cookies', () => ({ getAuthSession: mocks.session }));
vi.mock('@/lib/prisma', () => ({ prisma: { order: { findUnique: mocks.order } } }));
vi.mock('@/lib/trust', () => ({ getOrderTrustSnapshot: mocks.snapshot }));
import { GET } from '@/app/api/orders/[id]/trust/route';
const get = () => GET(new Request('http://127.0.0.1/api/orders/test/trust'), { params: Promise.resolve({ id: 'test' }) });
beforeEach(() => { vi.resetAllMocks(); mocks.session.mockResolvedValue({ userId: 'customer', role: 'CUSTOMER' }); mocks.order.mockResolvedValue({ id: 'test', userId: 'customer' }); mocks.snapshot.mockResolvedValue({ verification: null }); });
it('reads the snapshot without enabling schema bootstrap', async () => {
  expect((await get()).status).toBe(200); expect(mocks.snapshot).toHaveBeenCalledWith('test', false);
});
it.each(['42P01', '42703'])('requires explicit migration for %s', async code => {
  mocks.snapshot.mockRejectedValue({ meta: { code }, message: 'not exposed' });
  const response = await get(); expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: 'Trust schema migration required', code: 'TRUST_SCHEMA_MIGRATION_REQUIRED' });
});
it('does not disclose unknown database errors', async () => {
  mocks.snapshot.mockRejectedValue(new Error('private details'));
  const response = await get(); expect(response.status).toBe(500); expect(JSON.stringify(await response.json())).not.toContain('private details');
});
it('checks ownership before reading trust', async () => {
  mocks.order.mockResolvedValue({ id: 'test', userId: 'other' });
  expect((await get()).status).toBe(404); expect(mocks.snapshot).not.toHaveBeenCalled();
});
