import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { ACCEPTANCE_EMAIL, ACCEPTANCE_ROLE, ACCEPTANCE_RUN, ACCEPTANCE_SCHEMA, dedicatedAcceptanceTarget, isDedicatedAcceptance } from './acceptance-target';

type Environment = Record<string, string | undefined>;
export const PREVIEW_POLICY = 'zylo-preview-guard-v1';
export const STAGING_REFERENCE = 'tltcnxuhrqweyxpxjdtd';
export const CATALOG_ACCEPTANCE_SCHEMA = ACCEPTANCE_SCHEMA;
export const CATALOG_ACCEPTANCE_ROLE = ACCEPTANCE_ROLE;
const PRODUCTION_REFERENCE = 'uvembydjrayvnrooyywl';
const TEAM = 'team_u65NXxpRF4RdmU2jgzLMTlnm';
const PROJECT = 'prj_KYyr0ldIdiNLThhyCVq1jDAQRfxY';
const ATTESTATION_PATH = '/api/internal/preview-binding';
export { ATTESTATION_PATH };
export const PREVIEW_ACCESS_PATH = '/api/internal/preview-access';
export const PREVIEW_PRODUCT_IMAGE_PATH = '/api/internal/preview-product-image';
export const CATALOG_ACCEPTANCE_SAVE_PATH = '/api/products/create';
export const CATALOG_ACCEPTANCE_RUN = ACCEPTANCE_RUN;
export const CATALOG_ACCEPTANCE_EMAIL = ACCEPTANCE_EMAIL;

export function catalogAcceptanceOperation(request: Request, env: Environment) {
  try {
    const binding = runtimeBinding(env);
    const ticket = admissionFromHeaders(request.headers);
    if (!binding.catalogAcceptanceSchema || !ownerApprovedBrowserLogin(env) ||
        new URL(request.url).origin !== `https://${binding.hostname}` ||
        request.headers.get('origin') !== `https://${binding.hostname}` ||
        !admittedRequest(ticket, env)) return null;
    const claims = JSON.parse(Buffer.from(env.ZYLO_PREVIEW_KEY_BINDING_PROOF!.split('.')[0], 'base64url').toString('utf8'));
    const grant: Admission = JSON.parse(Buffer.from(ticket!.split('.')[0], 'base64url').toString('utf8'));
    if (claims.loginEmails.length !== 1 || claims.loginEmails[0] !== CATALOG_ACCEPTANCE_EMAIL ||
        grant.catalogAcceptanceRun !== CATALOG_ACCEPTANCE_RUN || grant.catalogAcceptanceEmail !== CATALOG_ACCEPTANCE_EMAIL ||
        grant.expiresAt > claims.expiresAt) return null;
    const path = new URL(request.url).pathname;
    const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (path === PREVIEW_PRODUCT_IMAGE_PATH && type === 'image/png' && request.method === 'POST') return 'image';
    if (path === CATALOG_ACCEPTANCE_SAVE_PATH && type === 'application/json') {
      if (request.method === 'POST') return 'submit';
      if (request.method === 'PATCH') return 'edit';
    }
    return null;
  } catch { return null; }
}
export const PREVIEW_COOKIE = '__Host-zylo-preview-admission';
export function admissionFromHeaders(incoming: { get(name: string): string | null }) {
  const explicit = incoming.get('x-zylo-preview-admission');
  if (explicit !== null) return explicit;
  const matches = (incoming.get('cookie') || '').split(';').map(x => x.trim()).filter(x => x.startsWith(PREVIEW_COOKIE + '='));
  if (matches.length !== 1) return null;
  const ticket = matches[0].slice(PREVIEW_COOKIE.length + 1);
  return /^[A-Za-z0-9_.-]{1,2048}$/.test(ticket) ? ticket : null;
}
// Next inlines this public build flag into the immutable Preview artifact.
// Runtime environment omission must not turn that artifact into an open app.
const buildPinnedQuarantine = process.env.NEXT_PUBLIC_ZYLO_PREVIEW_GUARD === '1';

export function isGuardedPreview(env: Environment) {
  return buildPinnedQuarantine || isDedicatedAcceptance(env) || env.NEXT_PUBLIC_ZYLO_PREVIEW_GUARD === '1' || env.VERCEL_ENV === 'preview' || env.ZYLO_PREVIEW_GUARD === '1' ||
    (env.VERCEL === '1' && env.VERCEL_ENV !== 'production');
}

function requireValue(ok: unknown) {
  if (!ok) throw new Error('PREVIEW_BINDING_UNVERIFIED');
}

function opaqueKeyProof(env: Environment) {
  try {
    const [body, signature, extra] = (env.ZYLO_PREVIEW_KEY_BINDING_PROOF || '').split('.');
    requireValue(body && signature && !extra && body.length < 2048);
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    requireValue(claims.project === STAGING_REFERENCE && claims.team === TEAM && claims.appProject === PROJECT &&
      claims.sourceCommit === env.ZYLO_PREVIEW_SOURCE_COMMIT && claims.method === 'STAGING_AUTH_SETTINGS_200' &&
      Number.isSafeInteger(claims.expiresAt) && claims.expiresAt > Date.now() && claims.expiresAt <= Date.now() + 7 * 24 * 60 * 60 * 1000);
    const proof = createHmac('sha256', signingKey(env)).update(body).update('\0').update(env.SUPABASE_SERVICE_ROLE_KEY || '')
      .update('\0').update(env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '');
    if (claims.browserLoginApproved === true) proof.update('\0').update(env.JWT_SECRET || '');
    const expected = proof.digest();
    const supplied = Buffer.from(signature, 'base64url');
    requireValue(expected.length === supplied.length && timingSafeEqual(expected, supplied));
    return true;
  } catch { return false; }
}

export function ownerApprovedBrowserView(env: Environment) {
  try {
    if (!isDedicatedAcceptance(env) && !opaqueKeyProof(env)) return false;
    const body = env.ZYLO_PREVIEW_KEY_BINDING_PROOF!.split('.')[0];
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (claims.browserReadOnlyApproved !== true) return false;
    runtimeBinding(env);
    return true;
  } catch { return false; }
}

// A read-only view approval alone never authorizes sign-in side effects.
export function ownerApprovedBrowserLogin(env: Environment) {
  try {
    if (!ownerApprovedBrowserView(env)) return false;
    const claims = JSON.parse(Buffer.from(env.ZYLO_PREVIEW_KEY_BINDING_PROOF!.split('.')[0], 'base64url').toString('utf8'));
    return claims.browserLoginApproved === true && /^[a-f0-9]{64}$/.test(env.JWT_SECRET || '') && Array.isArray(claims.loginEmails) &&
      claims.loginEmails.length > 0 && claims.loginEmails.length <= 10 &&
      claims.loginEmails.every((email: unknown) => typeof email === 'string' && email.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email === email.toLowerCase());
  } catch { return false; }
}

export function approvedPreviewLoginEmail(email: string, env: Environment) {
  if (!ownerApprovedBrowserLogin(env)) return false;
  const claims = JSON.parse(Buffer.from(env.ZYLO_PREVIEW_KEY_BINDING_PROOF!.split('.')[0], 'base64url').toString('utf8'));
  return claims.loginEmails.includes(email);
}

export function approvedProductImageTest(request: Request, env: Environment) {
  if (isDedicatedAcceptance(env) || !ownerApprovedBrowserLogin(env) || request.method !== 'POST' ||
      request.headers.get('origin') !== `https://${env.VERCEL_URL}` ||
      request.headers.get('content-type') !== 'image/png' ||
      !admittedRequest(admissionFromHeaders(request.headers), env) ||
      !readOnlyAdmission(admissionFromHeaders(request.headers))) return false;
  const capability = request.headers.get('x-zylo-product-image-test') || '';
  if (!/^[a-f0-9]{64}$/.test(capability)) return false;
  const claims = JSON.parse(Buffer.from(env.ZYLO_PREVIEW_KEY_BINDING_PROOF!.split('.')[0], 'base64url').toString('utf8'));
  const test = claims.productImageTest;
  if (!Number.isSafeInteger(test?.expiresAt) || test.expiresAt <= Date.now() ||
      test.expiresAt > Date.now() + 6 * 60_000 || !/^[a-f0-9]{64}$/.test(test.capabilitySha256 || '')) return false;
  return timingSafeEqual(createHash('sha256').update(capability).digest(), Buffer.from(test.capabilitySha256, 'hex'));
}

function projectClaim(key: string | undefined, role: string, env?: Environment) {
  requireValue(key && key.length <= 8192);
  if (key!.startsWith(role === 'service_role' ? 'sb_secret_' : 'sb_publishable_')) {
    requireValue(env && opaqueKeyProof(env));
    // Project/role assessment from authenticated Staging gateway proof, not a JWT signature.
    return { project: STAGING_REFERENCE, role, signatureVerified: false };
  }
  const parts = key!.split('.');
  requireValue(parts.length === 3);
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  requireValue(claims.ref === STAGING_REFERENCE && claims.role === role);
  requireValue(!JSON.stringify(claims).includes(PRODUCTION_REFERENCE));
  // This is a configuration claim check, NOT verification of a JWT signature.
  return { project: STAGING_REFERENCE, role, signatureVerified: false };
}

function databaseIdentity(value: string | undefined) {
  requireValue(value && !value.toLowerCase().includes(PRODUCTION_REFERENCE));
  const url = new URL(value!);
  requireValue(['postgres:', 'postgresql:'].includes(url.protocol));
  const username = decodeURIComponent(url.username);
  requireValue(!decodeURIComponent(value!).toLowerCase().includes(PRODUCTION_REFERENCE));
  requireValue(url.password && url.pathname === '/postgres' && !url.hash);
  const port = url.port || '5432';
  const direct = url.hostname === `db.${STAGING_REFERENCE}.supabase.co` && port === '5432' && username === 'postgres';
  const pooled = url.hostname === 'aws-1-ap-south-1.pooler.supabase.com' && ['5432', '6543'].includes(port) &&
    new RegExp(`^[a-z_][a-z0-9_]*\\.${STAGING_REFERENCE}$`).test(username);
  requireValue(direct || pooled);
  const parameters = new Set<string>();
  for (const [key] of url.searchParams) {
    requireValue(!parameters.has(key) && ['sslmode', 'sslrootcert', 'connection_limit', 'pool_timeout', 'pgbouncer'].includes(key));
    parameters.add(key);
  }
  requireValue(url.searchParams.get('sslmode') === 'verify-full');
  return { host: url.hostname, port: Number(port), database: 'postgres', username, project: STAGING_REFERENCE, tlsRequested: 'verify-full' };
}

function supabaseIdentity(value: string | undefined) {
  const url = new URL(value || 'invalid');
  requireValue(url.protocol === 'https:' && url.hostname === `${STAGING_REFERENCE}.supabase.co` &&
    !url.username && !url.password && !url.port && url.pathname === '/' && !url.search && !url.hash);
  return { host: url.hostname, project: STAGING_REFERENCE };
}

export function runtimeBinding(env: Environment) {
  requireValue(env.VERCEL_ENV === 'preview' && env.ZYLO_PREVIEW_GUARD === '1');
  requireValue(env.NODE_TLS_REJECT_UNAUTHORIZED !== '0' && !env.SSLKEYLOGFILE);
  requireValue(env.ZYLO_PREVIEW_TEAM_ID === TEAM && env.VERCEL_PROJECT_ID === PROJECT);
  requireValue(/^dpl_[A-Za-z0-9]+$/.test(env.VERCEL_DEPLOYMENT_ID || ''));
  requireValue(/^[a-f0-9]{40}$/.test(env.ZYLO_PREVIEW_SOURCE_COMMIT || ''));
  requireValue(/^[a-z0-9-]+\.vercel\.app$/.test(env.VERCEL_URL || ''));
  const context = {policy:PREVIEW_POLICY,deploymentId:env.VERCEL_DEPLOYMENT_ID!,sourceCommit:env.ZYLO_PREVIEW_SOURCE_COMMIT!,
    team:TEAM,project:PROJECT,environment:'preview',hostname:env.VERCEL_URL!,productionExclusion:'PRODUCTION_EXCLUDED',credentialAuthentication:'NOT_TESTED'};
  if (isDedicatedAcceptance(env)) {
    const target = dedicatedAcceptanceTarget(env,TEAM,PROJECT,signingKey(env));
    const evidence = {...context,verdict:'DEDICATED_ACCEPTANCE_MATCH',catalogAcceptanceSchema:CATALOG_ACCEPTANCE_SCHEMA,
      sharedStagingExclusion:'SHARED_STAGING_EXCLUDED',run:CATALOG_ACCEPTANCE_RUN,awsAccount:target.awsAccount,
      identity:{database:target.database,directDatabase:target.directDatabase,storage:target.storage,caSHA256:target.caSHA256}};
    return {...evidence,fingerprint:createHash('sha256').update(JSON.stringify(evidence)).digest('hex')};
  }
  for (const [key, value] of Object.entries(env)) {
    if (/DATABASE|SUPABASE|POSTGRES/.test(key) && value) {
      requireValue(!value.toLowerCase().includes(PRODUCTION_REFERENCE));
      if (/URL|URI/.test(key)) requireValue(['DATABASE_URL', 'DIRECT_DATABASE_URL', 'SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL'].includes(key));
    }
  }
  const identity = {
    database: databaseIdentity(env.DATABASE_URL),
    directDatabase: databaseIdentity(env.DIRECT_DATABASE_URL),
    supabase: supabaseIdentity(env.SUPABASE_URL),
    nextPublicSupabase: supabaseIdentity(env.NEXT_PUBLIC_SUPABASE_URL),
    serviceRoleClaim: projectClaim(env.SUPABASE_SERVICE_ROLE_KEY, 'service_role', env),
    anonymousClaim: projectClaim(env.NEXT_PUBLIC_SUPABASE_ANON_KEY, 'anon', env),
  };
  const catalogUser = `${CATALOG_ACCEPTANCE_ROLE}.${STAGING_REFERENCE}`;
  requireValue(identity.database.username !== catalogUser && identity.directDatabase.username !== catalogUser);
  const evidence = {
    policy: PREVIEW_POLICY, deploymentId: env.VERCEL_DEPLOYMENT_ID!, sourceCommit: env.ZYLO_PREVIEW_SOURCE_COMMIT!,
    team: TEAM, project: PROJECT, environment: 'preview', hostname: env.VERCEL_URL!, identity,
    verdict: 'STAGING_MATCH', productionExclusion: 'PRODUCTION_EXCLUDED', credentialAuthentication: 'NOT_TESTED',
    catalogAcceptanceSchema: undefined,
  };
  // Only non-secret identities are fingerprinted. Never hash passwords/tokens.
  return { ...evidence, fingerprint: createHash('sha256').update(JSON.stringify(evidence)).digest('hex') };
}

// Config-only diagnostics: use the same validators; return statuses, never values or exceptions.
export function runtimeFieldStatus(env: Environment) {
  if (isDedicatedAcceptance(env)) {
    const names=['NEXT_PUBLIC_ZYLO_ACCEPTANCE_ONLY','ZYLO_PREVIEW_CATALOG_SCHEMA','ZYLO_PREVIEW_ATTESTATION_KEY',
      'ZYLO_PREVIEW_KEY_BINDING_PROOF','DATABASE_URL','DIRECT_DATABASE_URL','ZYLO_ACCEPTANCE_DB_CA_PEM',
      'ZYLO_ACCEPTANCE_STORAGE_PUT_URL','ZYLO_ACCEPTANCE_STORAGE_GET_URL'];
    const fields=Object.fromEntries(names.map(name=>[name,{present:!!env[name],missing:!env[name],valid:null,expectedTargetMatch:null}]));
    let allChecksPassed=false;
    try { runtimeBinding(env); allChecksPassed=true; } catch { /* closed */ }
    return {mode:'DEDICATED_ACCEPTANCE',fields,allChecksPassed,
      productionExclusion:allChecksPassed?'PRODUCTION_EXCLUDED':'UNVERIFIED'};
  }
  const checks: Record<string, (value: string | undefined) => unknown> = {
    VERCEL_ENV: v => requireValue(v === 'preview'), ZYLO_PREVIEW_GUARD: v => requireValue(v === '1'),
    ZYLO_PREVIEW_TEAM_ID: v => requireValue(v === TEAM), VERCEL_PROJECT_ID: v => requireValue(v === PROJECT),
    VERCEL_DEPLOYMENT_ID: v => requireValue(/^dpl_[A-Za-z0-9]+$/.test(v || '')),
    ZYLO_PREVIEW_SOURCE_COMMIT: v => requireValue(/^[a-f0-9]{40}$/.test(v || '')),
    VERCEL_URL: v => requireValue(/^[a-z0-9-]+\.vercel\.app$/.test(v || '')),
    ZYLO_PREVIEW_ATTESTATION_KEY: v => requireValue(/^[a-f0-9]{64}$/.test(v || '')),
    DATABASE_URL: databaseIdentity, DIRECT_DATABASE_URL: databaseIdentity,
    SUPABASE_URL: supabaseIdentity, NEXT_PUBLIC_SUPABASE_URL: supabaseIdentity,
    SUPABASE_SERVICE_ROLE_KEY: v => projectClaim(v, 'service_role', env), NEXT_PUBLIC_SUPABASE_ANON_KEY: v => projectClaim(v, 'anon', env),
  };
  const fields = Object.fromEntries(Object.entries(checks).map(([name, test]) => {
    const present = typeof env[name] === 'string' && env[name]!.length > 0;
    let valid = false; try { test(env[name]); valid = true; } catch { /* fixed status only */ }
    const syntaxOnly = ['VERCEL_DEPLOYMENT_ID','ZYLO_PREVIEW_SOURCE_COMMIT','VERCEL_URL','ZYLO_PREVIEW_ATTESTATION_KEY'].includes(name);
    return [name, { present, missing: !present, valid, expectedTargetMatch: syntaxOnly ? null : valid }];
  }));
  const alternateURLNames = Object.keys(env).filter(k => /DATABASE|SUPABASE|POSTGRES/.test(k) && /URL|URI/.test(k) && env[k] && !['DATABASE_URL','DIRECT_DATABASE_URL','SUPABASE_URL','NEXT_PUBLIC_SUPABASE_URL'].includes(k));
  const tlsOverridesAbsent = env.NODE_TLS_REJECT_UNAUTHORIZED !== '0' && !env.SSLKEYLOGFILE;
  let allChecksPassed = false; try { runtimeBinding(env); allChecksPassed = true; } catch { /* closed */ }
  return { fields, alternateURLNames, tlsOverridesAbsent, allChecksPassed,
    productionExclusion: allChecksPassed ? 'PRODUCTION_EXCLUDED' : 'UNVERIFIED' };
}

function signingKey(env: Environment) {
  requireValue(/^[a-f0-9]{64}$/.test(env.ZYLO_PREVIEW_ATTESTATION_KEY || ''));
  return env.ZYLO_PREVIEW_ATTESTATION_KEY!;
}

export function attestationAuthorized(authorization: string | null, env: Environment) {
  try {
    const supplied = Buffer.from(authorization || '');
    const expected = Buffer.from(`Bearer ${signingKey(env)}`);
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  } catch { return false; }
}

export type Admission = { policy: string; deploymentId: string; fingerprint: string; expiresAt: number; access?: 'read-only';
  catalogAcceptanceRun?: string; catalogAcceptanceEmail?: string };
export function readOnlyAdmission(ticket: string | null) {
  try { return JSON.parse(Buffer.from((ticket || '').split('.')[0], 'base64url').toString('utf8')).access === 'read-only'; }
  catch { return false; }
}

// Host-only review tool primitive. There is deliberately NO HTTP ticket issuer.
// A later owner-authorized operator must compare provider ID/source/protection
// with the authenticated attestation before calling this function.
export function signAdmission(claims: Admission, key: string) {
  requireValue(/^[a-f0-9]{64}$/.test(key));
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`;
}

export function admittedRequest(ticket: string | null, env: Environment, now = Date.now()) {
  try {
    if (!ticket || ticket.length > 2048) return false;
    const binding = runtimeBinding(env), [body, signature, extra] = ticket.split('.');
    if (!body || !signature || extra !== undefined) return false;
    const expected = createHmac('sha256', signingKey(env)).update(body).digest();
    const provided = Buffer.from(signature, 'base64url');
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return false;
    const claims: Admission = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    const accessAllowed = claims.access === 'read-only' ||
      (claims.access === undefined && !binding.catalogAcceptanceSchema);
    const scoped = claims.catalogAcceptanceRun !== undefined || claims.catalogAcceptanceEmail !== undefined;
    const scopeAllowed = !scoped || (binding.catalogAcceptanceSchema === CATALOG_ACCEPTANCE_SCHEMA &&
      claims.catalogAcceptanceRun === CATALOG_ACCEPTANCE_RUN && claims.catalogAcceptanceEmail === CATALOG_ACCEPTANCE_EMAIL);
    return accessAllowed && scopeAllowed && claims.policy === PREVIEW_POLICY && claims.deploymentId === binding.deploymentId &&
      claims.fingerprint === binding.fingerprint && Number.isSafeInteger(claims.expiresAt) &&
      claims.expiresAt > now && claims.expiresAt <= now + 15 * 60 * 1000;
  } catch { return false; }
}

export function previewDecision(pathname: string, method: string, hostname: string,
  authorization: string | null, ticket: string | null, env: Environment) {
  if (!isGuardedPreview(env)) return 'PASS';
  if (hostname !== env.VERCEL_URL) return 'BLOCK'; // aliases/custom hosts stay closed
  if (pathname === PREVIEW_ACCESS_PATH && ['GET', 'POST'].includes(method)) return 'BOOTSTRAP';
  if (pathname === ATTESTATION_PATH && method === 'GET') return attestationAuthorized(authorization, env) ? 'ATTEST' : 'BLOCK';
  return admittedRequest(ticket, env) ? 'PASS' : 'BLOCK';
}
