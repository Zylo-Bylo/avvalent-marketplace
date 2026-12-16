import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: query } }));
import { assertPostgresColumns } from '@/lib/postgres-schema-readiness';

describe('PostgreSQL runtime schema readiness', () => {
  beforeEach(() => query.mockReset());

  it('accepts existing columns using a static metadata SELECT only', async () => {
    query.mockResolvedValue([{ table_name: 'Inventory', column_name: 'currentStock' }]);
    await expect(assertPostgresColumns({ Inventory: ['currentStock'] })).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, ...values] = query.mock.calls[0];
    expect(sql.join('')).toMatch(/^\s*SELECT table_name, column_name FROM information_schema.columns/);
    expect(sql.join('')).not.toMatch(/\b(CREATE|ALTER|INSERT|UPDATE|DELETE)\b/i);
    expect(values).toEqual([]);
  });

  it('fails closed for a missing table without attempting preparation', async () => {
    query.mockResolvedValue([]);
    await expect(assertPostgresColumns({ Inventory: ['currentStock'] }))
      .rejects.toThrow('MIGRATION_REQUIRED: Inventory.currentStock');
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('reports only missing fields and propagates denied metadata access', async () => {
    query.mockResolvedValueOnce([{ table_name: 'ProductVariant', column_name: 'sku' }]);
    await expect(assertPostgresColumns({ ProductVariant: ['sku', 'vendorPrice'] }))
      .rejects.toThrow('MIGRATION_REQUIRED: ProductVariant.vendorPrice');
    query.mockRejectedValueOnce(new Error('42501'));
    await expect(assertPostgresColumns({ Inventory: ['currentStock'] })).rejects.toThrow('42501');
  });
});
