import { describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { guardPreviewPrisma } from '../../lib/preview-prisma';

const url = process.env.DATABASE_URL;
const fixture = process.env.VENDOR_CATALOG_TEST === '1' && url?.startsWith('file:') && url.endsWith('/vendor-flow-test.db');
describe.skipIf(!fixture)('real Prisma adapter on an admitted offline synthetic SQLite copy', () => {
  it('preserves batching/callback/raw queries while denying queries and transactions before admission', async () => {
    const original = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: url! }) });
    let allowed = false;
    const guarded = guardPreviewPrisma(original, async () => { if (!allowed) throw new Error('SYNTHETIC_QUARANTINED'); });
    try {
      await expect(guarded.product.count()).rejects.toThrow('SYNTHETIC_QUARANTINED');
      await expect(guarded.$queryRawUnsafe('SELECT 1')).rejects.toThrow('SYNTHETIC_QUARANTINED');
      await expect(guarded.$connect()).rejects.toThrow('SYNTHETIC_QUARANTINED');
      await expect(guarded.$transaction(async () => 1)).rejects.toThrow('SYNTHETIC_QUARANTINED');
      allowed = true;
      const counts = await guarded.$transaction([guarded.product.count(), guarded.productVariant.count()]);
      expect(counts.every(count => count >= 0)).toBe(true);
      expect(await guarded.$transaction(tx => tx.product.count())).toBe(counts[0]);
      expect(await guarded.$queryRawUnsafe('SELECT 1 AS synthetic')).toEqual([{ synthetic: BigInt(1) }]);
      allowed = false;
      await expect(guarded.product.count()).rejects.toThrow('SYNTHETIC_QUARANTINED');
    } finally { await original.$disconnect(); }
  });
});
