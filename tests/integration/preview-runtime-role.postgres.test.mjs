import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const state = vi.hoisted(() => ({ writer: null, pool: null, flipTLS: false, proofCalls: 0 }));
vi.mock('@/lib/prisma', async () => {
  if (process.env.PAYMENT_SAFETY_LOCAL_TEST !== '20261125') throw Error('LOCAL_FIXTURE_REQUIRED');
  const { createRequire } = await import('node:module'), req = createRequire(process.env.PAYMENT_FIXTURE_PACKAGE);
  const { PrismaClient } = req('./fixture-client'), { PrismaPg } = req('@prisma/adapter-pg'), { Pool } = req('pg');
  state.pool=new Pool({host:'127.0.0.1',port:55503,user:'phase1_runtime_proposed',database:'payment_safety_20261125',max:1,application_name:'phase1_role_attestation_test'});
  state.writer=new PrismaClient({adapter:new PrismaPg(state.pool,{disposeExternalPool:true})});
  return { isPostgres: true, prisma: state.writer };
});
// Local PostgreSQL uses loopback trust. Real hosted TLS must still be observed after deployment.
vi.mock('@/lib/preview-runtime-db', () => ({ previewRuntimeTLS: () => ({
  authorized: true, protocol: 'TLSv1.3', lease: state.flipTLS && ++state.proofCalls > 1 ? 'changed' : 'local-mock',
}) }));
import { prisma } from '@/lib/prisma';
import { attestPreviewRuntimeRole } from '@/lib/preview-runtime-role';
const req = createRequire(import.meta.url), { Client } = req('pg');
const db = new Client({host:'127.0.0.1',port:55503,user:'payment_fixture_admin',database:'payment_safety_20261125',connectionTimeoutMillis:15000});
const expected = { role: 'phase1_runtime_proposed', database: 'payment_safety_20261125' };
const checks = []; let before, roleEvidence, negativeSQLSTATE;
const digest = async () => {
  const rows = {};
  for (const table of ['Order','Product','Inventory','StockMovement']) rows[table] =
    (await db.query('SELECT row_to_json(t)::text AS row FROM "'+table+'" t ORDER BY id')).rows;
  rows.schema = (await db.query("SELECT table_name,column_name,data_type FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position")).rows;
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
};
beforeAll(async () => { await db.connect(); expect((await db.query('SHOW server_version')).rows[0].server_version.startsWith('17.6')).toBe(true); before = await digest(); });
it('reads the actual limited role and permissions through the shared interactive transaction', async () => {
  roleEvidence = await prisma.$transaction(tx => attestPreviewRuntimeRole(tx, expected, 'local-binding'));
  expect(roleEvidence.identity.session_user).toBe(expected.role);
  expect(roleEvidence.identity.current_user).toBe(expected.role);
  expect(roleEvidence.identity.read_only).toBe('on');
  expect(roleEvidence.role.rolsuper).toBe(false); expect(roleEvidence.role.rolbypassrls).toBe(false);
  expect(roleEvidence.role.schema_create).toBe(false); expect(roleEvidence.access).toHaveLength(14);
  expect(roleEvidence.access.every(row => row.present)).toBe(true);
  checks.push('ACTUAL_LOCAL_ROLE_AND_METADATA_PASS');
});
it('rejects an unexpected effective role', async () => {
  expect((await prisma.$transaction(tx => attestPreviewRuntimeRole(tx, {...expected, role: 'another'}, 'local-binding'))).identityMatch).toBe(false);
  checks.push('ROLE_MISMATCH_REJECTED');
});
it('rejects an attestation whose connection lease changes', async () => {
  state.flipTLS = true; state.proofCalls = 0;
  try { await expect(prisma.$transaction(tx => attestPreviewRuntimeRole(tx, expected, 'local-binding')))
    .rejects.toThrow('PREVIEW_RUNTIME_ROLE_UNVERIFIED'); }
  finally { state.flipTLS = false; }
  checks.push('MOCKED_TLS_LEASE_CHANGE_REJECTED');
});
it('proves that a write is rejected inside an attestation-style read-only transaction', async () => {
  let error;
  try { await prisma.$transaction(async tx => { await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    await tx.$executeRaw`UPDATE "Product" SET inventory=inventory`; }); } catch (e) { error = e; }
  negativeSQLSTATE = error?.meta?.code || String(error?.message).match(/\b25006\b/)?.[0];
  expect(negativeSQLSTATE).toBe('25006'); checks.push('READ_ONLY_WRITE_DENIED_25006');
});
afterAll(async () => {
  try { const after = await digest(); expect(after).toBe(before);
    fs.writeFileSync(process.env.PAYMENT_TEST_EVIDENCE, JSON.stringify({checks,roleEvidence,
      negativeSQLSTATE,before,after,unchanged:true,tls:'MOCKED_FOR_LOCAL_SQL_TEST_ONLY',
      hostedRuntimeRole:'UNVERIFIED',providerRequests:0},null,2));
  } finally { await state.writer?.$disconnect(); await db.end(); }
});
