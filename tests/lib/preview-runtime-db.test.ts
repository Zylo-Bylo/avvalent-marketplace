import { beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ listeners: {} as Record<string, (...args: any[]) => void>, config: vi.fn() }));
vi.mock('pg', () => ({ Pool: class { on(name: string, fn: (...args: any[]) => void) { m.listeners[name] = fn; } } }));
vi.mock('@/lib/preview-postgres', () => ({ previewPostgresOptions: m.config }));
import { createPreviewRuntimePool, previewRuntimeTLS } from '@/lib/preview-runtime-db';
beforeEach(() => { m.listeners = {}; vi.clearAllMocks(); global.zyloPreviewRuntimeTLS = undefined;
  m.config.mockReturnValue({ ssl: { ca: 'PUBLIC_CA', minVersion: 'TLSv1.2' } }); });
it('records only authorization actually observed on the pool socket', () => {
  createPreviewRuntimePool('SYNTHETIC_PRIVATE_CONFIG', 'binding');
  expect(() => previewRuntimeTLS('binding')).toThrow('TLS_UNVERIFIED');
  m.listeners.connect({ connection: { stream: { encrypted: true, authorized: true, getProtocol: () => 'TLSv1.3' } } });
  const proof = previewRuntimeTLS('binding');
  expect(proof.authorized).toBe(true); expect(proof.protocol).toBe('TLSv1.3');
  expect(JSON.stringify(proof)).not.toContain('SYNTHETIC_PRIVATE_CONFIG');
  expect(() => previewRuntimeTLS('another-binding')).toThrow();
});
it.each([
  { encrypted: true, authorized: false, protocol: 'TLSv1.3' },
  { encrypted: false, authorized: true, protocol: 'TLSv1.3' },
  { encrypted: true, authorized: true, protocol: 'TLSv1.1' },
])('destroys a connection with missing or inadequate TLS evidence: %j', x => {
  const destroy = vi.fn(); createPreviewRuntimePool('SYNTHETIC', 'binding');
  m.listeners.connect({ connection: { stream: { ...x, getProtocol: () => x.protocol, destroy } } });
  expect(destroy).toHaveBeenCalledOnce(); expect(() => previewRuntimeTLS('binding')).toThrow();
});
it('invalidates prior evidence after a pool error', () => {
  createPreviewRuntimePool('SYNTHETIC', 'binding');
  m.listeners.connect({ connection: { stream: { encrypted: true, authorized: true, getProtocol: () => 'TLSv1.2' } } });
  m.listeners.error(new Error('PRIVATE_RAW_EXCEPTION'));
  expect(() => previewRuntimeTLS('binding')).toThrow('TLS_UNVERIFIED');
});
