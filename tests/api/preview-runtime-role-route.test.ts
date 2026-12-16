import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const m = vi.hoisted(() => ({ guarded: vi.fn(), auth: vi.fn(), binding: vi.fn(), inspect: vi.fn() }));
vi.mock('@/lib/preview-policy', () => ({ isGuardedPreview: m.guarded, attestationAuthorized: m.auth,
  runtimeBinding: m.binding, runtimeFieldStatus: () => ({ fields: {} }) }));
vi.mock('@/lib/prisma', () => ({ inspectPreviewRuntimeRole: m.inspect }));
import { GET } from '@/app/api/internal/preview-binding/route';
const req = () => new NextRequest('https://synthetic-preview.vercel.app/api/internal/preview-binding?mode=role',
  { headers: { authorization: 'Bearer SYNTHETIC' } });
beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv('VERCEL_URL', 'synthetic-preview.vercel.app');
  m.guarded.mockReturnValue(true); m.auth.mockReturnValue(true); m.binding.mockReturnValue({ verdict: 'STAGING_MATCH',
    deploymentId: 'dpl_synthetic', sourceCommit: 'a'.repeat(40), fingerprint: 'binding',
    identity: { database: { username: 'app_backend.tltcnxuhrqweyxpxjdtd', database: 'postgres' } } });
  m.inspect.mockResolvedValue({ identityMatch: true, identity: { current_user: 'app_backend' }, tls: { authorized: true } });
});
afterEach(() => vi.unstubAllEnvs());
it.each(['production', 'unauthorized', 'wrong-host'])('does not connect for %s', async kind => {
  if (kind === 'production') m.guarded.mockReturnValue(false);
  if (kind === 'unauthorized') m.auth.mockReturnValue(false);
  if (kind === 'wrong-host') vi.stubEnv('VERCEL_URL', 'another-preview.vercel.app');
  expect((await GET(req())).status).toBe(404); expect(m.inspect).not.toHaveBeenCalled();
});
it('rejects a non-Staging target before role inspection', async () => {
  m.binding.mockReturnValue({ verdict: 'DEDICATED_ACCEPTANCE_MATCH' });
  expect((await GET(req())).status).toBe(403); expect(m.inspect).not.toHaveBeenCalled();
});
it('uses the fixed read-only inspector without issuing application write admission', async () => {
  const r = await GET(req()); expect(r.status).toBe(200);
  expect(m.inspect).toHaveBeenCalledWith('Bearer SYNTHETIC', 'synthetic-preview.vercel.app');
});
it('returns a blocked status while preserving useful non-secret mismatched identity', async () => {
  m.inspect.mockResolvedValue({ identityMatch: false, identity: { current_user: 'unexpected' } });
  const r = await GET(req()); expect(r.status).toBe(503);
  expect((await r.json()).evidence.identity.current_user).toBe('unexpected');
});
it('never exposes raw database failures', async () => {
  m.inspect.mockRejectedValue(new Error('postgresql://user:PRIVATE@host/db'));
  const r = await GET(req()); expect(r.status).toBe(503);
  expect(JSON.stringify(await r.json())).not.toMatch(/PRIVATE|postgresql|stack|password/);
});
