import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ base: null as any, construct: vi.fn(), transaction: vi.fn(), attest: vi.fn(), pool: vi.fn() }));
vi.mock('@prisma/client', () => ({ PrismaClient: class { constructor() { m.construct(); return m.base; } } }));
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: class {} }));
vi.mock('@prisma/adapter-better-sqlite3', () => ({ PrismaBetterSqlite3: class {} }));
vi.mock('pg', () => { class Pool {} return { Pool, default: { Pool } }; });
vi.mock('dotenv', () => ({ default: { config: vi.fn() } }));
vi.mock('@/lib/preview-runtime-db', () => ({ createPreviewRuntimePool: m.pool }));
vi.mock('@/lib/preview-runtime-role', () => ({ attestPreviewRuntimeRole: m.attest }));
const stage = 'tltcnxuhrqweyxpxjdtd', key = 'a'.repeat(64), host = 'synthetic-preview.vercel.app';
const jwt = (role: string) => 'synthetic.' + Buffer.from(JSON.stringify({ ref: stage, role })).toString('base64url') + '.synthetic';
beforeEach(() => {
  vi.resetModules(); vi.clearAllMocks();
  for (const k of ['ZYLO_QUOTE_PREVIEW_MODE','ZYLO_PREVIEW_BUILD','NEXT_PUBLIC_ZYLO_PREVIEW_GUARD','NEXT_PUBLIC_ZYLO_ACCEPTANCE_ONLY','SSLKEYLOGFILE','NODE_TLS_REJECT_UNAUTHORIZED']) vi.stubEnv(k, undefined);
  const env = { VERCEL_ENV: 'preview', ZYLO_PREVIEW_GUARD: '1', VERCEL_URL: host,
    VERCEL_PROJECT_ID: 'prj_KYyr0ldIdiNLThhyCVq1jDAQRfxY', ZYLO_PREVIEW_TEAM_ID: 'team_u65NXxpRF4RdmU2jgzLMTlnm',
    VERCEL_DEPLOYMENT_ID: 'dpl_synthetic', ZYLO_PREVIEW_SOURCE_COMMIT: 'b'.repeat(40), ZYLO_PREVIEW_ATTESTATION_KEY: key,
    DATABASE_URL: `postgresql://app_backend.${stage}:synthetic@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=verify-full`,
    DIRECT_DATABASE_URL: `postgresql://app_backend.${stage}:synthetic@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=verify-full`,
    SUPABASE_URL: `https://${stage}.supabase.co`, NEXT_PUBLIC_SUPABASE_URL: `https://${stage}.supabase.co`,
    SUPABASE_SERVICE_ROLE_KEY: jwt('service_role'), NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt('anon') };
  for (const [k,v] of Object.entries(env)) vi.stubEnv(k,v);
  m.base = { $extends: vi.fn(() => m.base), $transaction: m.transaction };
  m.transaction.mockImplementation(fn => fn('SAME_BASE_TRANSACTION'));
  m.pool.mockReturnValue({ synthetic: true }); m.attest.mockResolvedValue({ identityMatch: true });
});
afterEach(() => vi.unstubAllEnvs());
it('inspects the same base client without opening application admission', async () => {
  const mod = await import('@/lib/prisma');
  await expect(mod.prisma.$transaction(async () => null)).rejects.toThrow('PREVIEW_DATA_ACCESS_QUARANTINED');
  expect(m.transaction).not.toHaveBeenCalled();
  await expect(mod.inspectPreviewRuntimeRole('Bearer '+key,host)).resolves.toEqual({identityMatch:true});
  expect(m.construct).toHaveBeenCalledOnce(); expect(m.transaction).toHaveBeenCalledOnce();
  expect(m.attest).toHaveBeenCalledWith('SAME_BASE_TRANSACTION',
    {role:'app_backend',database:'postgres'},expect.stringMatching(/^[a-f0-9]{64}$/));
  expect(m.transaction.mock.calls[0][1]).toEqual({maxWait:3000,timeout:10000});
});
it.each(['authorization','host','production','configuration'])('rejects %s before executing SQL', async kind => {
  const mod = await import('@/lib/prisma');
  if(kind==='production')vi.stubEnv('VERCEL_ENV','production');
  if(kind==='configuration')vi.stubEnv('DATABASE_URL',process.env.DATABASE_URL!.replace(':synthetic@',':changed@'));
  await expect(mod.inspectPreviewRuntimeRole(kind==='authorization'?'Bearer wrong':'Bearer '+key,
    kind==='host'?'other.vercel.app':host)).rejects.toThrow();
  expect(m.transaction).not.toHaveBeenCalled();
});
it('does not instantiate or connect a database in build mode', async () => {
  vi.stubEnv('ZYLO_PREVIEW_BUILD','1'); const mod=await import('@/lib/prisma');
  await expect(mod.inspectPreviewRuntimeRole('Bearer '+key,host)).rejects.toThrow();
  expect(m.construct).not.toHaveBeenCalled();expect(m.transaction).not.toHaveBeenCalled();
});
