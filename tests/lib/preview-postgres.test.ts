import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { previewPostgresOptions } from '../../lib/preview-postgres';
const url='postgresql://postgres.tltcnxuhrqweyxpxjdtd:synthetic-password@aws-1-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=verify-full&sslrootcert=/missing/source/certificates/supabase-root-2021.crt&pgbouncer=true';
describe('bundled Preview PostgreSQL CA',()=>{
 it('replaces absent source path with hash-pinned CA and preserves strict TLS/SNI',()=>{
  const config=previewPostgresOptions(url);expect(config.connectionString).not.toContain('sslrootcert');expect(config.connectionString).not.toContain('sslmode');
  expect(new URL(config.connectionString).searchParams.get('pgbouncer')).toBe('true');expect(config.ssl.minVersion).toBe('TLSv1.2');
  expect(config.ssl.servername).toBe('aws-1-ap-south-1.pooler.supabase.com');expect(config.ssl).not.toHaveProperty('rejectUnauthorized');
  const client=new Client(config);expect((client as unknown as {connectionParameters:{ssl:{ca:string}}}).connectionParameters.ssl.ca).toBe(config.ssl.ca);
  expect(config.ssl.ca).toBe(readFileSync('certificates/supabase-root-2021.crt','utf8'));
 });
 it('fails closed on altered/missing CA, wrong host or TLS bypass',()=>{
  expect(()=>previewPostgresOptions(url,()=>Buffer.from('synthetic wrong CA'))).toThrow('PREVIEW_CA_TRUST_UNVERIFIED');
  expect(()=>previewPostgresOptions(url,()=>{throw Error('synthetic missing CA');})).toThrow();
  expect(()=>previewPostgresOptions(url.replace('verify-full','no-verify'))).toThrow();
  expect(()=>previewPostgresOptions(url.replace('aws-1-ap-south-1.pooler.supabase.com','production.invalid'))).toThrow();
 });
});
