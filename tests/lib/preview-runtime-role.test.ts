import { beforeEach, expect, it, vi } from 'vitest';
const proof = vi.hoisted(() => vi.fn());
vi.mock('@/lib/preview-runtime-db', () => ({ previewRuntimeTLS: proof }));
import { attestPreviewRuntimeRole } from '@/lib/preview-runtime-role';
const expected = { role: 'app_backend', database: 'postgres' };
function fixture(overrides = {}) {
  const identity = { session_user: 'app_backend', current_user: 'app_backend', database: 'postgres',
    read_only: 'on', version: '17.6', pid: 42, ...overrides };
  const role = { rolname: 'app_backend', rolsuper: false, rolbypassrls: false, rolinherit: false,
    rolcreaterole: false, rolcreatedb: false, schema_create: false };
  const tx = { $executeRaw: vi.fn().mockResolvedValue(0), $queryRaw: vi.fn()
    .mockResolvedValueOnce([identity]).mockResolvedValueOnce([role])
    .mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ pid: 42 }]) };
  return { tx, role };
}
beforeEach(() => { proof.mockReset(); proof.mockReturnValue({ lease: 'one', authorized: true, protocol: 'TLSv1.3' }); });
it('makes the transaction read-only first and returns role evidence, not permission acceptance', async () => {
  const { tx } = fixture(); const r = await attestPreviewRuntimeRole(tx as any, expected, 'binding');
  expect(tx.$executeRaw.mock.calls[0][0].join('')).toBe('SET TRANSACTION READ ONLY');
  expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.$queryRaw.mock.invocationCallOrder[0]);
  expect(r.identity.current_user).toBe('app_backend'); expect(r.tls.authorized).toBe(true);
  expect(r.scope).toBe('EFFECTIVE_ROLE_EVIDENCE_NOT_PERMISSION_ACCEPTANCE');
  expect(r.elevatedRoleReviewRequired).toBe(false);
});
it.each([{ current_user: 'other' }, { session_user: 'other' }, { database: 'other' }])
  ('reports non-secret mismatched identity without accepting it: %j', async change => {
    expect((await attestPreviewRuntimeRole(fixture(change).tx as any, expected, 'binding')).identityMatch).toBe(false);
  });
it('rejects missing read-only enforcement', async () => {
  await expect(attestPreviewRuntimeRole(fixture({read_only:'off'}).tx as any, expected, 'binding')).rejects.toThrow('ROLE_UNVERIFIED');
});
it('rejects a changed TLS connection lease', async () => {
  proof.mockReturnValueOnce({ lease: 'one', authorized: true }).mockReturnValueOnce({ lease: 'two', authorized: true });
  await expect(attestPreviewRuntimeRole(fixture().tx as any, expected, 'binding')).rejects.toThrow('ROLE_UNVERIFIED');
});
it('reports bypass/elevated privileges as requiring review', async () => {
  const { tx, role } = fixture(); role.rolbypassrls = true;
  expect((await attestPreviewRuntimeRole(tx as any, expected, 'binding')).elevatedRoleReviewRequired).toBe(true);
});
