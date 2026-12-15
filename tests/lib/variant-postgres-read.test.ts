import { afterEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ raw: vi.fn(), tagged: vi.fn() }));

vi.mock('../../lib/prisma', () => ({
  isPostgres: true,
  prisma: { $queryRawUnsafe: state.raw, $queryRaw: state.tagged },
}));
vi.mock('../../lib/preview-policy', () => ({ isGuardedPreview: () => false }));
vi.mock('../../lib/preview-request', () => ({ assertPreviewDataAccess: vi.fn() }));

import { readVariantsForProducts } from '../../lib/variants';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it.each(['postgresql:', 'postgres:'])('binds PostgreSQL product IDs as one JSON value for %s', async scheme => {
  vi.stubEnv('DATABASE_URL', scheme + '//synthetic@localhost/disposable');
  const ids = ['product-a', "product-b'"];
  const rows = [{ id: 'variant-a', productId: 'product-a', barcode: null }];
  state.tagged.mockResolvedValueOnce(rows);

  expect(await readVariantsForProducts(ids)).toEqual(rows);
  expect(state.tagged).toHaveBeenCalledOnce();
  const [parts, parameters] = state.tagged.mock.calls[0];
  const sql = parts.join('?');
  expect(sql).toContain('jsonb_array_elements_text(CAST(? AS JSONB))');
  expect(sql).not.toMatch(/ALTER|CREATE|UPDATE|DELETE/);
  expect(sql).not.toContain(ids[1]);
  expect(JSON.parse(parameters)).toEqual(ids);
  expect(state.raw).not.toHaveBeenCalled();
});

it('does not query for an empty product list', async () => {
  vi.stubEnv('DATABASE_URL', 'postgresql://synthetic@localhost/disposable');

  expect(await readVariantsForProducts([])).toEqual([]);
  expect(state.raw).not.toHaveBeenCalled();
  expect(state.tagged).not.toHaveBeenCalled();
});
