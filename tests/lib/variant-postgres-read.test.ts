import { afterEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ raw: vi.fn(), tagged: vi.fn() }));

vi.mock('../../lib/prisma', () => ({
  prisma: { $queryRawUnsafe: state.raw, $queryRaw: state.tagged },
}));
vi.mock('../../lib/preview-policy', () => ({ isGuardedPreview: () => false }));
vi.mock('../../lib/preview-request', () => ({ assertPreviewDataAccess: vi.fn() }));

import { readVariantsForProducts } from '../../lib/variants';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it.each(['postgresql:', 'postgres:'])('binds PostgreSQL product IDs as one text array for %s', async scheme => {
  vi.stubEnv('DATABASE_URL', scheme + '//synthetic@localhost/disposable');
  const ids = ['product-a', "product-b'"];
  const rows = [{ id: 'variant-a', productId: 'product-a', barcode: null }];
  state.raw.mockResolvedValueOnce(rows);

  expect(await readVariantsForProducts(ids)).toEqual(rows);
  expect(state.raw).toHaveBeenCalledOnce();
  const [sql, parameters] = state.raw.mock.calls[0];
  expect(sql).toContain('"productId" = ANY($1::text[])');
  expect(sql).not.toMatch(/ALTER|CREATE|UPDATE|DELETE/);
  expect(parameters).toEqual(ids);
  expect(state.tagged).not.toHaveBeenCalled();
});

it('does not query for an empty product list', async () => {
  vi.stubEnv('DATABASE_URL', 'postgresql://synthetic@localhost/disposable');

  expect(await readVariantsForProducts([])).toEqual([]);
  expect(state.raw).not.toHaveBeenCalled();
});
