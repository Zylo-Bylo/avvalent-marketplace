import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PREVIEW_CA_SHA256 = '1dcaafbf6fda7f21e34ff35825c1a1354408ea11e5839157e690af851c73453a';
export function acceptancePostgresOptions(value: string, host: string, ca: string) {
  const url = new URL(value);
  if (url.hostname !== host || url.search !== '?sslmode=verify-full') throw Error('PREVIEW_POSTGRES_TLS_UNVERIFIED');
  url.search = ''; // pg lets URL SSL options override the explicit pinned CA.
  return {connectionString:url.href,ssl:{ca,minVersion:'TLSv1.2' as const,servername:host},
    max:2,connectionTimeoutMillis:5000,statement_timeout:10000};
}

export function previewPostgresOptions(value: string, readCA = () => readFileSync(join(process.cwd(), 'certificates/supabase-root-2021.crt'))) {
  const url = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['aws-1-ap-south-1.pooler.supabase.com', 'db.tltcnxuhrqweyxpxjdtd.supabase.co'].includes(url.hostname) ||
    url.searchParams.get('sslmode') !== 'verify-full') throw new Error('PREVIEW_POSTGRES_TLS_UNVERIFIED');
  const ca = readCA();
  if (createHash('sha256').update(ca).digest('hex') !== PREVIEW_CA_SHA256) throw new Error('PREVIEW_CA_TRUST_UNVERIFIED');
  // pg-connection-string otherwise reads the deployment-incompatible sslrootcert path,
  // and URL SSL fields override an explicit SSL object. Replace both with pinned trust.
  for (const name of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) url.searchParams.delete(name);
  return { connectionString: url.href, ssl: { ca: ca.toString('utf8'), minVersion: 'TLSv1.2' as const, servername: url.hostname } };
}
