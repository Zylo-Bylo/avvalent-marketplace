import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { runtimeBinding, previewDecision, signAdmission, PREVIEW_POLICY, admittedRequest, isGuardedPreview } from '../../lib/preview-policy';
import { guardPreviewPrisma, disabledBuildDatabase } from '../../lib/preview-prisma';
import { assertPreviewDataAccess, guardedProviderFetch } from '../../lib/preview-request';
import { GET } from '../../app/api/internal/preview-binding/route';
import { proxy } from '../../proxy';
import { buildEnvironment, assertNoEnvFiles, assertBuildProject, buildDatabase } from '../../scripts/preview-build-policy.mjs';
import { reviewPreviewAttestation, type PreviewControlReceipt } from '../../lib/preview-attestation-review';

const { incomingHeaders } = vi.hoisted(() => ({ incomingHeaders: vi.fn() }));
vi.mock('next/headers', () => ({ headers: incomingHeaders }));
const staging = 'tltcnxuhrqweyxpxjdtd', production = 'uvembydjrayvnrooyywl';
const key = 'a'.repeat(64), hostname = 'zylo-synthetic-preview.vercel.app';
const jwt = (ref: string, role: string) => 'synthetic.' + Buffer.from(JSON.stringify({ ref, role })).toString('base64url') + '.synthetic';
function environment() {
  return {
    VERCEL: '1', VERCEL_ENV: 'preview', ZYLO_PREVIEW_GUARD: '1', VERCEL_URL: hostname,
    VERCEL_DEPLOYMENT_ID: 'dpl_synthetic1', VERCEL_PROJECT_ID: 'prj_KYyr0ldIdiNLThhyCVq1jDAQRfxY',
    ZYLO_PREVIEW_TEAM_ID: 'team_u65NXxpRF4RdmU2jgzLMTlnm', ZYLO_PREVIEW_SOURCE_COMMIT: '8'.repeat(40),
    ZYLO_PREVIEW_ATTESTATION_KEY: key,
    DATABASE_URL: `postgresql://app_runtime.${staging}:synthetic-password@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=verify-full`,
    DIRECT_DATABASE_URL: `postgresql://postgres:synthetic-password@db.${staging}.supabase.co:5432/postgres?sslmode=verify-full`,
    SUPABASE_URL: `https://${staging}.supabase.co`, NEXT_PUBLIC_SUPABASE_URL: `https://${staging}.supabase.co`,
    SUPABASE_SERVICE_ROLE_KEY: jwt(staging, 'service_role'), NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt(staging, 'anon'),
  };
}
function ticket(env = environment(), expiresAt = Date.now() + 60000) {
  const binding = runtimeBinding(env);
  return signAdmission({ policy: PREVIEW_POLICY, deploymentId: binding.deploymentId, fingerprint: binding.fingerprint, expiresAt }, key);
}
function installEnv(env = environment()) { for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v); }
beforeEach(() => { vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('OFFLINE_NETWORK_FORBIDDEN')); });
afterEach(() => { vi.unstubAllEnvs(); });

describe('effective binding and sanitized evidence', () => {
  it('matches the current deployment, all destinations and non-secret fingerprint', () => {
    const result = runtimeBinding(environment());
    expect(result.verdict).toBe('STAGING_MATCH');
    expect(result.productionExclusion).toBe('PRODUCTION_EXCLUDED');
    expect(result.credentialAuthentication).toBe('NOT_TESTED');
    const serialized = JSON.stringify(result);
    for (const secret of ['synthetic-password', jwt(staging, 'service_role'), jwt(staging, 'anon'), key, 'postgresql://']) expect(serialized).not.toContain(secret);
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(['DATABASE_URL', 'DIRECT_DATABASE_URL', 'SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'VERCEL_DEPLOYMENT_ID', 'VERCEL_PROJECT_ID', 'ZYLO_PREVIEW_TEAM_ID', 'ZYLO_PREVIEW_SOURCE_COMMIT'] as const)('rejects missing %s', field => {
    const env = environment(); delete (env as Record<string, string>)[field]; expect(() => runtimeBinding(env)).toThrow();
  });
  it.each(['DATABASE_URL', 'DIRECT_DATABASE_URL', 'SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL'] as const)('rejects Production in %s', field => {
    const env = environment(); env[field] = env[field].replace(staging, production); expect(() => runtimeBinding(env)).toThrow();
  });
  it.each(['SUPABASE_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY'] as const)('rejects Production token claim in %s', field => {
    const env = environment(); env[field] = jwt(production, field.includes('ANON') ? 'anon' : 'service_role'); expect(() => runtimeBinding(env)).toThrow();
  });
  it.each(['https://example.com', `https://${staging}.supabase.co.attacker.invalid`, `https://${staging}.supabase.co/path`])('rejects noncanonical Supabase URL %s', value => {
    expect(() => runtimeBinding({ ...environment(), SUPABASE_URL: value })).toThrow();
  });
  it('rejects wrong DB host/user/database, TLS bypass and unsupported alias URL', () => {
    const env = environment();
    for (const value of [env.DATABASE_URL.replace('aws-1-', 'aws-0-'), env.DATABASE_URL.replace(staging, 'wrong'), env.DATABASE_URL.replace('/postgres?', '/other?'), env.DATABASE_URL.replace('verify-full', 'no-verify'), env.DATABASE_URL + '&sslmode=no-verify']) expect(() => runtimeBinding({ ...env, DATABASE_URL: value })).toThrow();
    expect(() => runtimeBinding({ ...env, POSTGRES_URL: env.DATABASE_URL })).toThrow();
  });
  it('opaque new Supabase keys remain UNKNOWN rather than inferred', () => {
    expect(() => runtimeBinding({ ...environment(), SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_synthetic' })).toThrow();
  });
});

describe('default-closed route admission', () => {
  it.each(['/', '/api/products', '/api/products/create', '/_next/static/test.js', '/favicon.ico', '/api/cron/nightly', '/api/internal/preview-binding/extra'])('blocks %s without admission', pathname => {
    expect(previewDecision(pathname, 'GET', hostname, null, null, environment())).toBe('BLOCK');
  });
  it('only authenticated GET attestation is excepted; POST and forged/missing keys fail', () => {
    expect(previewDecision('/api/internal/preview-binding', 'GET', hostname, `Bearer ${key}`, null, environment())).toBe('ATTEST');
    for (const authorization of [null, 'Bearer wrong']) expect(previewDecision('/api/internal/preview-binding', 'GET', hostname, authorization, null, environment())).toBe('BLOCK');
    expect(previewDecision('/api/internal/preview-binding', 'POST', hostname, `Bearer ${key}`, null, environment())).toBe('BLOCK');
  });
  it('valid host-issued ticket permits requests only on admitted immutable hostname', () => {
    const env = environment(), signed = ticket(env);
    expect(previewDecision('/api/products', 'GET', hostname, null, signed, env)).toBe('PASS');
    for (const alias of ['zylo-buylo.com', 'branch-alias.vercel.app', 'attacker.invalid']) expect(previewDecision('/api/products', 'GET', alias, null, signed, env)).toBe('BLOCK');
  });
  it('rejects expired, overlong-lived, tampered, wrong-deployment and changed-binding tickets', () => {
    const env = environment();
    expect(admittedRequest(ticket(env, Date.now() - 1000), env)).toBe(false);
    expect(admittedRequest(ticket(env, Date.now() + 16 * 60000), env)).toBe(false);
    expect(admittedRequest(ticket(env) + 'x', env)).toBe(false);
    expect(admittedRequest(ticket(env), { ...env, VERCEL_DEPLOYMENT_ID: 'dpl_other' })).toBe(false);
    expect(admittedRequest(ticket(env), { ...env, DATABASE_URL: env.DATABASE_URL.replace(':5432/', ':6543/') })).toBe(false);
  });
  it('missing platform environment fails closed; Production/local behavior is preserved', () => {
    expect(isGuardedPreview({ VERCEL: '1' })).toBe(true);
    expect(isGuardedPreview({ NEXT_PUBLIC_ZYLO_PREVIEW_GUARD: '1' })).toBe(true);
    expect(previewDecision('/', 'GET', hostname, null, null, { VERCEL: '1' })).toBe('BLOCK');
    expect(previewDecision('/', 'GET', 'zylo-buylo.com', null, null, { VERCEL: '1', VERCEL_ENV: 'production' })).toBe('PASS');
    expect(previewDecision('/', 'GET', 'localhost', null, null, {})).toBe('PASS');
  });
  it('actual proxy ignores automation/middleware bypass headers without an admission', () => {
    installEnv();
    const request = new NextRequest(`https://${hostname}/api/products`, { headers: { 'x-vercel-protection-bypass': 'synthetic', 'x-middleware-subrequest': 'proxy:proxy' } });
    expect(proxy(request).status).toBe(503);
    const admitted = new NextRequest(`https://${hostname}/api/products`, { headers: { 'x-zylo-preview-admission': ticket() } });
    expect(proxy(admitted).headers.get('x-middleware-next')).toBe('1');
  });
});

describe('attestation route has no database/provider operations', () => {
  it('returns same-process sanitized configuration and does not release application routes', async () => {
    installEnv();
    const response = await GET(new NextRequest(`https://${hostname}/api/internal/preview-binding`, { headers: { authorization: `Bearer ${key}` } }));
    expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toContain('no-store');
    expect((await response.json()).deploymentId).toBe('dpl_synthetic1');
    expect(proxy(new NextRequest(`https://${hostname}/`)).status).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('wrong auth returns no configuration; wrong binding returns UNKNOWN without secret-bearing error', async () => {
    installEnv();expect((await GET(new NextRequest(`https://${hostname}/api/internal/preview-binding`))).status).toBe(404);
    vi.stubEnv('DATABASE_URL', 'malformed-synthetic-secret');
    const response = await GET(new NextRequest(`https://${hostname}/api/internal/preview-binding`, { headers: { authorization: `Bearer ${key}` } }));
    expect(response.status).toBe(503);expect(await response.text()).not.toContain('synthetic-secret');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('host review ties attestation to independent provider/artifact evidence', () => {
  function control(): PreviewControlReceipt {
    return { deploymentId: 'dpl_synthetic1', team: 'team_u65NXxpRF4RdmU2jgzLMTlnm',
      project: 'prj_KYyr0ldIdiNLThhyCVq1jDAQRfxY', target: 'preview', hostname,
      sourceCommit: '8'.repeat(40), artifactSHA256: 'b'.repeat(64),
      allHostnamesProtected: true, credentialFreeBuildVerified: true };
  }
  it('returns unsigned five-minute claims only for the matching source/deployment', () => {
    const now = Date.now(), claims = reviewPreviewAttestation(runtimeBinding(environment()), control(), '8'.repeat(40), now);
    expect(claims.deploymentId).toBe('dpl_synthetic1');expect(claims.expiresAt).toBe(now + 300000);
    expect(claims).not.toHaveProperty('token');expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    { deploymentId: 'dpl_other' }, { team: 'team_other' }, { project: 'prj_other' },
    { sourceCommit: '9'.repeat(40) }, { target: 'production' }, { hostname: 'other.vercel.app' },
    { allHostnamesProtected: false }, { credentialFreeBuildVerified: false }, { artifactSHA256: '' },
  ])('blocks incomplete or mismatched control evidence %#', changed => {
    expect(() => reviewPreviewAttestation(runtimeBinding(environment()), { ...control(), ...changed } as PreviewControlReceipt, '8'.repeat(40))).toThrow('HOST_REVIEW_BLOCKED');
  });
  it('rejects modified attestation body/fingerprint and the historical candidate', () => {
    const binding = runtimeBinding(environment());
    expect(() => reviewPreviewAttestation({ ...binding, sourceCommit: '9'.repeat(40) }, control(), '8'.repeat(40))).toThrow();
    expect(() => reviewPreviewAttestation(binding, control(), '8316712abb0cad84d4883ec3d4632dcbb6348172')).toThrow();
  });
});

describe('background/build data-access barrier', () => {
  it('rejects background/no-request and missing-ticket requests before Supabase fetch', async () => {
    installEnv();incomingHeaders.mockRejectedValue(new Error('NO_REQUEST'));
    await expect(guardedProviderFetch('https://example.invalid')).rejects.toThrow('QUARANTINED');
    incomingHeaders.mockResolvedValue(new Headers());await expect(assertPreviewDataAccess()).rejects.toThrow('QUARANTINED');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('valid HTTP admission passes, but build mode still denies it', async () => {
    installEnv();incomingHeaders.mockResolvedValue(new Headers({ host: hostname, 'x-zylo-preview-admission': ticket() }));
    await expect(assertPreviewDataAccess()).resolves.toBeUndefined();
    vi.stubEnv('ZYLO_PREVIEW_BUILD', '1');await expect(assertPreviewDataAccess()).rejects.toThrow('BUILD_DATA_ACCESS_DISABLED');
  });
  it('admitted provider fetch pins Staging origin and rejects redirects', async () => {
    installEnv();incomingHeaders.mockResolvedValue(new Headers({ host: hostname, 'x-zylo-preview-admission': ticket() }));
    await expect(guardedProviderFetch(`https://${production}.supabase.co/storage/v1`)).rejects.toThrow('DESTINATION_BLOCKED');
    expect(fetch).not.toHaveBeenCalled();
    vi.mocked(fetch).mockResolvedValue(new Response('{}'));
    await guardedProviderFetch(`https://${staging}.supabase.co/storage/v1`, { redirect: 'follow' });
    expect(fetch).toHaveBeenCalledWith(`https://${staging}.supabase.co/storage/v1`, { redirect: 'error' });
  });
  it('a valid ticket cannot bypass the independent data barrier on an alias host', async () => {
    installEnv();incomingHeaders.mockResolvedValue(new Headers({ host: 'alias.vercel.app', 'x-zylo-preview-admission': ticket() }));
    await expect(assertPreviewDataAccess()).rejects.toThrow('QUARANTINED');expect(fetch).not.toHaveBeenCalled();
  });
  it('Prisma blocks model/raw query callbacks, connect and transactions before driver invocation', async () => {
    const query = vi.fn(), connect = vi.fn(), transaction = vi.fn();let extension: { query: { $allOperations: (input: { args: object; query: typeof query }) => Promise<unknown> } };
    const fake = { $extends: vi.fn(options => { extension = options;return { $connect: connect, $transaction: transaction }; }) };
    const deny = vi.fn(async () => { throw new Error('QUARANTINED'); });
    const guarded = guardPreviewPrisma(fake as never, deny);
    await expect(extension!.query.$allOperations({ args: {}, query })).rejects.toThrow('QUARANTINED');
    await expect(guarded.$connect()).rejects.toThrow('QUARANTINED');
    await expect(guarded.$transaction(async () => 'unused')).rejects.toThrow('QUARANTINED');
    expect(query).not.toHaveBeenCalled();expect(connect).not.toHaveBeenCalled();expect(transaction).not.toHaveBeenCalled();
    expect(() => disabledBuildDatabase().$connect).toThrow('BUILD_DATA_ACCESS_DISABLED');
  });
  it('Prisma permitted callback preserves original query arguments and result', async () => {
    const query = vi.fn(async args => args);let extension: { query: { $allOperations: (input: { args: object; query: typeof query }) => Promise<unknown> } };
    guardPreviewPrisma({ $extends: (options: typeof extension) => { extension = options;return {}; } } as never, async () => {});
    const args = { where: { id: 'synthetic' } };
    expect(await extension!.query.$allOperations({ args, query })).toEqual(args);
  });
});

describe('credential-free build boundary', () => {
  it('does not forward writable credentials, unknown secrets, inherited defaults or TLS/Node overrides', () => {
    const supplied = { ...environment(), PGHOST: 'forbidden', PGPASSWORD: 'synthetic-secret', VERCEL_TOKEN: 'synthetic-token', VERCEL_OIDC_TOKEN: 'synthetic-token', UNKNOWN_SECRET: 'synthetic-secret', NODE_OPTIONS: '--require forbidden', NODE_TLS_REJECT_UNAUTHORIZED: '0', HTTP_PROXY: 'forbidden', PATH: '/reviewed/bin' };
    const built = buildEnvironment(supplied);
    expect(built.DATABASE_URL).toBe(buildDatabase);expect(built.DIRECT_DATABASE_URL).toBe(buildDatabase);
    for (const key of ['SUPABASE_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'VERCEL_TOKEN', 'VERCEL_OIDC_TOKEN', 'ZYLO_PREVIEW_ATTESTATION_KEY', 'UNKNOWN_SECRET', 'PGHOST', 'PGPASSWORD', 'NODE_OPTIONS', 'NODE_TLS_REJECT_UNAUTHORIZED', 'HTTP_PROXY']) expect(built).not.toHaveProperty(key);
    expect(built.ZYLO_PREVIEW_BUILD).toBe('1');expect(built.NEXT_PUBLIC_ZYLO_PREVIEW_GUARD).toBe('1');
    expect(JSON.stringify(built)).not.toContain('synthetic-secret');
  });
  it('rejects dotenv files before a build subprocess can run', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zylo-preview-build-test-'));
    try {
      fs.writeFileSync(path.join(root, '.env.example'), 'EXAMPLE=not-a-secret');expect(() => assertNoEnvFiles(root)).not.toThrow();
      fs.writeFileSync(path.join(root, '.env.local'), 'SYNTHETIC=fixture');expect(() => assertNoEnvFiles(root)).toThrow('BUILD_ENV_FILE_REFUSED');
    } finally {
      if (!path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep) || !path.basename(root).startsWith('zylo-preview-build-test-')) throw new Error('UNSAFE_FIXTURE_CLEANUP');
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it('requires pinned offline project settings and refuses CLI linking/pull fallback', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zylo-preview-build-test-'));
    try {
      expect(() => assertBuildProject(root)).toThrow('PROJECT_SETTINGS_REQUIRED');
      fs.mkdirSync(path.join(root, '.vercel'));
      const settings = { projectId: 'prj_KYyr0ldIdiNLThhyCVq1jDAQRfxY', orgId: 'team_u65NXxpRF4RdmU2jgzLMTlnm',
        settings: { framework: 'nextjs', buildCommand: 'npm run vercel-build', installCommand: 'npm ci', rootDirectory: null } };
      const filename = path.join(root, '.vercel', 'project.json');
      fs.writeFileSync(filename, JSON.stringify(settings));expect(() => assertBuildProject(root)).not.toThrow();
      fs.writeFileSync(filename, JSON.stringify({ ...settings, orgId: 'wrong-team' }));expect(() => assertBuildProject(root)).toThrow('SETTINGS_MISMATCH');
      fs.writeFileSync(path.join(root, '.npmrc'), 'SYNTHETIC=fixture');expect(() => assertNoEnvFiles(root)).toThrow('NPM_CONFIG_REFUSED');
    } finally {
      if (!path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep) || !path.basename(root).startsWith('zylo-preview-build-test-')) throw new Error('UNSAFE_FIXTURE_CLEANUP');
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
