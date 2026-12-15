import { afterEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ prisma: vi.fn(), adapter: vi.fn(), provider: vi.fn() }));
vi.mock('@prisma/client', () => ({ PrismaClient: mocks.prisma }));
vi.mock('@prisma/adapter-better-sqlite3', () => ({ PrismaBetterSqlite3: mocks.adapter }));
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: mocks.adapter }));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.provider }));
afterEach(() => vi.unstubAllEnvs());
it('build imports instantiate no database adapter/client and no browser provider', async () => {
  vi.stubEnv('ZYLO_PREVIEW_BUILD', '1');
  const { prisma } = await import('../../lib/prisma');
  expect(() => prisma.product).toThrow('PREVIEW_BUILD_DATA_ACCESS_DISABLED');
  expect(mocks.prisma).not.toHaveBeenCalled();expect(mocks.adapter).not.toHaveBeenCalled();
  const { supabase } = await import('../../lib/supabase');
  expect(() => supabase.auth).toThrow('PREVIEW_BROWSER_PROVIDER_DISABLED');
  expect(mocks.provider).not.toHaveBeenCalled();
});
it('invalid Preview binding does not instantiate a database client or fall back to SQLite', async () => {
  vi.resetModules();vi.stubEnv('ZYLO_PREVIEW_BUILD', '0');vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('ZYLO_PREVIEW_GUARD','1');vi.stubEnv('ZYLO_PREVIEW_TEAM_ID', 'invalid-synthetic-team');
  const { prisma } = await import('../../lib/prisma');
  expect(() => prisma.product).toThrow('PREVIEW_BINDING_UNVERIFIED');
  expect(mocks.prisma).not.toHaveBeenCalled();expect(mocks.adapter).not.toHaveBeenCalled();
});
it('the artifact quarantine marker remains effective without runtime platform markers', async () => {
  vi.resetModules();vi.stubEnv('NEXT_PUBLIC_ZYLO_PREVIEW_GUARD', '1');
  const { isGuardedPreview } = await import('../../lib/preview-policy');
  expect(isGuardedPreview({})).toBe(true);
});
