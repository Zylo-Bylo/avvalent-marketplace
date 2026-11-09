import { createHash, createHmac, timingSafeEqual, X509Certificate } from 'node:crypto';

type Env = Record<string, string | undefined>;
export const ACCEPTANCE_DB = 'zylo_acceptance_300_a';
export const ACCEPTANCE_SCHEMA = 'zylo_catalog_acceptance';
export const ACCEPTANCE_ROLE = 'zylo_catalog_acceptance_writer';
export const ACCEPTANCE_RUN = 'zb-stg-at-300-20261109-a';
export const ACCEPTANCE_EMAIL = 'vendor.staging@zylo-buylo.com';
export const ACCEPTANCE_OBJECT_KEY = `preview-catalog-test/${ACCEPTANCE_RUN}/synthetic.png`;
export const ACCEPTANCE_IMAGE_PATH = '/api/internal/preview-product-image';
const pinned = process.env.NEXT_PUBLIC_ZYLO_ACCEPTANCE_ONLY === '1';
const blockedRefs = /tltcnxuhrqweyxpxjdtd|uvembydjrayvnrooyywl/i;

export function isDedicatedAcceptance(env: Env) {
  return pinned || env.NEXT_PUBLIC_ZYLO_ACCEPTANCE_ONLY === '1' || env.ZYLO_PREVIEW_CATALOG_SCHEMA !== undefined ||
    Object.keys(env).some(k => k.startsWith('ZYLO_ACCEPTANCE_'));
}

function need(ok: unknown): asserts ok {
  if (!ok) throw Error('PREVIEW_BINDING_UNVERIFIED');
}

function dedicatedDatabase(value: string | undefined, expectedHost: unknown) {
  need(typeof value === 'string' && !blockedRefs.test(decodeURIComponent(value)));
  const url = new URL(value);
  need(url.protocol === 'postgresql:' && url.hostname === expectedHost &&
    /^[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9-]+\.us-east-1\.rds\.amazonaws\.com$/.test(url.hostname) &&
    url.hostname.startsWith('zylo-acceptance-300-a.') && url.port === '5432' && url.username === ACCEPTANCE_ROLE &&
    url.password && url.pathname === `/${ACCEPTANCE_DB}` && !url.hash && url.search === '?sslmode=verify-full');
  return {host:url.hostname,port:5432,database:ACCEPTANCE_DB,username:ACCEPTANCE_ROLE,tlsRequested:'verify-full' as const};
}

function objectUrl(value: string | undefined, host: string, method: 'PUT' | 'GET') {
  need(typeof value === 'string' && value.length <= 4096);
  const url = new URL(value);
  need(url.origin === `https://${host}` && url.pathname === `/${ACCEPTANCE_OBJECT_KEY}` &&
    !url.username && !url.password && !url.hash && !blockedRefs.test(decodeURIComponent(value)));
  const query = url.searchParams;
  const required = ['X-Amz-Algorithm','X-Amz-Credential','X-Amz-Date','X-Amz-Expires','X-Amz-SignedHeaders','X-Amz-Signature','X-Amz-Security-Token'];
  need([...query].length === required.length && required.every(k => query.getAll(k).length === 1 && query.get(k)) &&
    query.get('X-Amz-Algorithm') === 'AWS4-HMAC-SHA256' && /^[a-f0-9]{64}$/.test(query.get('X-Amz-Signature') || '') &&
    query.get('X-Amz-SignedHeaders') === (method === 'PUT' ? 'content-type;host;if-none-match;x-amz-expected-bucket-owner' : 'host;x-amz-expected-bucket-owner'));
  const date = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(query.get('X-Amz-Date') || '');
  need(date && new RegExp(`^ASIA[A-Z0-9]{16}/${date[1]}${date[2]}${date[3]}/us-east-1/s3/aws4_request$`).test(query.get('X-Amz-Credential') || ''));
  const start = Date.parse(`${date[1]}-${date[2]}-${date[3]}T${date[4]}:${date[5]}:${date[6]}Z`);
  const seconds = Number(query.get('X-Amz-Expires'));
  need(/^\d{1,4}$/.test(query.get('X-Amz-Expires') || '') && seconds > 0 && seconds <= 7200 &&
    start <= Date.now() + 60_000 && start + seconds * 1000 > Date.now());
  return value;
}

export function dedicatedAcceptanceTarget(env: Env, team: string, project: string, signingKey: string) {
  need(env.ZYLO_PREVIEW_CATALOG_SCHEMA === ACCEPTANCE_SCHEMA && env.NEXT_PUBLIC_ZYLO_ACCEPTANCE_ONLY === '1' &&
    !env.NODE_EXTRA_CA_CERTS && !env.SSL_CERT_FILE && !env.SSL_CERT_DIR && !env.NODE_OPTIONS);
  for (const [name,value] of Object.entries(env)) {
    if (value && /SUPABASE|^PG|POSTGRES|DATABASE|^AWS_(?:ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN)$/i.test(name)) {
      need(['DATABASE_URL','DIRECT_DATABASE_URL'].includes(name));
    }
  }
  const [body, signature, extra] = (env.ZYLO_PREVIEW_KEY_BINDING_PROOF || '').split('.');
  need(body && signature && !extra && body.length < 2048);
  const claims = JSON.parse(Buffer.from(body,'base64url').toString('utf8'));
  need(claims.mode === 'DEDICATED_RDS_S3' && claims.run === ACCEPTANCE_RUN && claims.team === team && claims.appProject === project &&
    claims.sourceCommit === env.ZYLO_PREVIEW_SOURCE_COMMIT && Number.isSafeInteger(claims.expiresAt) && claims.expiresAt > Date.now() &&
    claims.expiresAt <= Date.now()+2*60*60_000 && /^\d{12}$/.test(claims.awsAccount || '') &&
    (claims.browserLoginApproved !== true || (claims.browserReadOnlyApproved === true &&
      Array.isArray(claims.loginEmails) && claims.loginEmails.length === 1 && claims.loginEmails[0] === ACCEPTANCE_EMAIL &&
      /^[a-f0-9]{64}$/.test(env.JWT_SECRET || ''))));
  const db = dedicatedDatabase(env.DATABASE_URL,claims.dbHost);
  const directDatabase = dedicatedDatabase(env.DIRECT_DATABASE_URL,claims.dbHost);
  need(env.DATABASE_URL === env.DIRECT_DATABASE_URL);
  const ca = env.ZYLO_ACCEPTANCE_DB_CA_PEM;
  need(typeof ca === 'string' && ca.length <= 65000 && /^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----\s*$/.test(ca));
  const certs = ca.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
  need(certs?.length && !ca.replace(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g,'').trim() &&
    certs.every(pem=>new X509Certificate(pem).ca));
  const caSHA256 = createHash('sha256').update(ca).digest('hex');
  need(caSHA256 === claims.dbCaSHA256);
  const bucket = `zylo-acceptance-${claims.awsAccount}-300-a`;
  const host = `${bucket}.s3.us-east-1.amazonaws.com`;
  const put = objectUrl(env.ZYLO_ACCEPTANCE_STORAGE_PUT_URL,host,'PUT');
  const get = objectUrl(env.ZYLO_ACCEPTANCE_STORAGE_GET_URL,host,'GET');
  const expected = createHmac('sha256',signingKey).update(JSON.stringify([body,env.DATABASE_URL,env.DIRECT_DATABASE_URL,ca,put,get,env.JWT_SECRET||''])).digest();
  const provided = Buffer.from(signature,'base64url');
  need(provided.length === expected.length && timingSafeEqual(provided,expected));
  return {claims, database:db,directDatabase,storage:{host,bucket,objectKey:ACCEPTANCE_OBJECT_KEY,access:'PRIVATE_EXACT_OBJECT' as const},
    caSHA256,awsAccount:claims.awsAccount as string};
}

export async function acceptanceDatabaseMatches(tx: { $queryRaw: (strings: TemplateStringsArray) => Promise<unknown> }) {
  const rows = await tx.$queryRaw`SELECT current_user::text AS role, current_database()::text AS database,
    current_schemas(false)::text[] AS path` as {role:string;database:string;path:string[]}[];
  return rows.length === 1 && rows[0].role === ACCEPTANCE_ROLE && rows[0].database === ACCEPTANCE_DB &&
    rows[0].path.length === 1 && rows[0].path[0] === ACCEPTANCE_SCHEMA;
}
