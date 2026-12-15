import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createHash, createHmac } from 'node:crypto';
import { consumePreviewLoginSecurityWrite, withPreviewLoginSecurityWrite } from '../../lib/preview-login-security';
import { approvedPreviewLoginEmail, ownerApprovedBrowserLogin, runtimeBinding, signAdmission, PREVIEW_COOKIE } from '../../lib/preview-policy';
import { proxy } from '../../proxy';
import { POST as uploadTestImage } from '../../app/api/internal/preview-product-image/route';
import { dedicatedAcceptanceFixture } from '../helpers/dedicated-acceptance';
import { acceptancePostgresOptions } from '../../lib/preview-postgres';

const vendorSession = vi.hoisted(() => vi.fn());
const findVendor = vi.hoisted(() => vi.fn());
vi.mock('../../lib/session-cookies', () => ({ getAuthSession: vendorSession }));
vi.mock('../../lib/prisma', () => ({ prisma: { user: { findUnique: findVendor } } }));

const userId='synthetic-user', args={where:{id:userId},data:{failedLoginAttempts:0,lockedUntil:null}};
it('security writes need an active one-use scoped grant',async()=>{
 expect(consumePreviewLoginSecurityWrite('User','update',args)).toBe(false);
 await withPreviewLoginSecurityWrite(userId,async()=>{
  expect(consumePreviewLoginSecurityWrite('User','update',args)).toBe(true);
  expect(consumePreviewLoginSecurityWrite('User','update',args)).toBe(false);
 });
 expect(consumePreviewLoginSecurityWrite('User','update',args)).toBe(false);
});

it('admits only the fixed image and uses one non-overwriting Staging object request', async () => {
 const capability = 'f'.repeat(64);
 const email = 'vendor.staging@zylo-buylo.com';
 const proof = { capabilitySha256: createHash('sha256').update(capability).digest('hex'), expiresAt: Date.now() + 60_000 };
 const e = fixture(true, [email], proof);
 for (const [name, value] of Object.entries(e)) vi.stubEnv(name, value);
 const binding = runtimeBinding(e);
 const cookie = PREVIEW_COOKIE + '=' + signAdmission({ policy:binding.policy, deploymentId:binding.deploymentId,
  fingerprint:binding.fingerprint, expiresAt:Date.now()+60_000, access:'read-only' }, key);
 const fixtureBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGNwDLhDEmIY1TCqYfhqAABwwm0Q4QiYCgAAAABJRU5ErkJggg==', 'base64');
 const url = `https://${host}/api/internal/preview-product-image`;
 const request = (body: Uint8Array, authorization = capability, target = url) => new NextRequest(target, {
  method: 'POST', headers: { cookie, origin: `https://${host}`, 'content-type':'image/png', 'x-zylo-product-image-test':authorization },
  body: new Uint8Array(body),
 });
 expect(proxy(request(fixtureBytes, '')).status).toBe(503);
 expect(proxy(request(fixtureBytes, capability, `https://${host}/api/products/create`)).status).toBe(503);
 expect(proxy(request(fixtureBytes)).headers.get('x-middleware-next')).toBe('1');
 vendorSession.mockResolvedValue({ role:'VENDOR', userId:'synthetic' });
 findVendor.mockResolvedValue({ role:'VENDOR', email:'wrong@example.test', emailVerified:true, vendorProfile:{status:'APPROVED'} });
 expect((await uploadTestImage(request(fixtureBytes))).status).toBe(403);
 findVendor.mockResolvedValue({ role:'VENDOR', email, emailVerified:true, vendorProfile:{status:'APPROVED'} });
 expect((await uploadTestImage(request(new Uint8Array([1])))).status).toBe(400);
 expect(fetch).not.toHaveBeenCalled();
 vi.mocked(fetch).mockResolvedValueOnce(new Response(null, {status:200}));
 expect((await uploadTestImage(request(fixtureBytes))).status).toBe(200);
 expect(fetch).toHaveBeenCalledOnce();
 const [destination, options] = vi.mocked(fetch).mock.calls[0];
 expect(destination).toBe(`https://${ref}.supabase.co/storage/v1/object/zylo-buylo-uploads/preview-image-test/dpl_synthetic/synthetic.png`);
 expect(options?.method).toBe('POST');
 expect(new Headers(options?.headers).get('x-upsert')).toBe('false');
 vi.stubEnv('ZYLO_PREVIEW_KEY_BINDING_PROOF', fixture(true, [email], {...proof, expiresAt:Date.now()-1000}).ZYLO_PREVIEW_KEY_BINDING_PROOF);
 expect(proxy(request(fixtureBytes)).status).toBe(503);
});
it.each([
 ['Product','update',args], ['User','updateMany',args], [undefined,'$executeRaw',args],
 ['User','update',{...args,where:{id:'another-user'}}],
 ['User','update',{...args,data:{...args.data,role:'ADMIN'}}],
 ['User','update',{...args,data:{...args.data,emailOtpHash:'forbidden'}}],
 ['User','update',{...args,data:{...args.data,vendorProfile:{create:{}}}}],
 ['User','update',{...args,include:{vendorProfile:true}}],
 ['User','update',{...args,data:{...args.data,failedLoginAttempts:{increment:1}}}],
 ['User','update',{...args,data:{...args.data,failedLoginAttempts:-1}}],
 ['User','update',{...args,data:{...args.data,lockedUntil:new Date(Date.now()+2*60*60000)}}],
 ] as const)('rejects out-of-scope mutation %#', async(model,operation,input)=>{
 await withPreviewLoginSecurityWrite(userId,async()=>expect(consumePreviewLoginSecurityWrite(model,operation,input)).toBe(false));
});
it('retains failed-login lockout and revokes grants after errors',async()=>{
 await withPreviewLoginSecurityWrite(userId,async()=>expect(consumePreviewLoginSecurityWrite('User','update',
  {where:{id:userId},data:{failedLoginAttempts:5,lockedUntil:new Date(Date.now()+15*60000)}})).toBe(true));
 await expect(withPreviewLoginSecurityWrite(userId,async()=>{throw Error('synthetic');})).rejects.toThrow('synthetic');
 expect(consumePreviewLoginSecurityWrite('User','update',args)).toBe(false);
});

const host='zylo-buylo-synthetic.vercel.app',ref='tltcnxuhrqweyxpxjdtd',key='a'.repeat(64);
function fixture(loginApproved=true, emails:unknown=['owner@example.test'], productImageTest?: unknown, catalogAcceptanceSchema?: string) {
 const e={VERCEL_ENV:'preview',ZYLO_PREVIEW_GUARD:'1',VERCEL_URL:host,VERCEL_PROJECT_ID:'prj_KYyr0ldIdiNLThhyCVq1jDAQRfxY',VERCEL_DEPLOYMENT_ID:'dpl_synthetic',
  ZYLO_PREVIEW_TEAM_ID:'team_u65NXxpRF4RdmU2jgzLMTlnm',ZYLO_PREVIEW_SOURCE_COMMIT:'8'.repeat(40),ZYLO_PREVIEW_ATTESTATION_KEY:key,
  DATABASE_URL:`postgresql://postgres.${ref}:synthetic@aws-1-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=verify-full`,
  DIRECT_DATABASE_URL:`postgresql://postgres.${ref}:synthetic@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=verify-full`,
  SUPABASE_URL:`https://${ref}.supabase.co`,NEXT_PUBLIC_SUPABASE_URL:`https://${ref}.supabase.co`,SUPABASE_SERVICE_ROLE_KEY:'sb_secret_synthetic',NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_synthetic',JWT_SECRET:'d'.repeat(64),ZYLO_PREVIEW_KEY_BINDING_PROOF:''};
 const body=Buffer.from(JSON.stringify({project:ref,team:e.ZYLO_PREVIEW_TEAM_ID,appProject:e.VERCEL_PROJECT_ID,sourceCommit:e.ZYLO_PREVIEW_SOURCE_COMMIT,
  method:'STAGING_AUTH_SETTINGS_200',expiresAt:Date.now()+60*60000,browserReadOnlyApproved:true,browserLoginApproved:loginApproved,loginEmails:emails,productImageTest,catalogAcceptanceSchema})).toString('base64url');
 const hmac=createHmac('sha256',key).update(body).update('\0').update(e.SUPABASE_SERVICE_ROLE_KEY).update('\0').update(e.NEXT_PUBLIC_SUPABASE_ANON_KEY);
 if(loginApproved)hmac.update('\0').update(e.JWT_SECRET);
 e.ZYLO_PREVIEW_KEY_BINDING_PROOF=body+'.'+hmac.digest('base64url');
 return e;
}
beforeEach(()=>{vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('OFFLINE_NETWORK_FORBIDDEN'));});
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();});
it('view-only approval never enables login and account allowlist is mandatory',()=>{
 expect(ownerApprovedBrowserLogin(fixture(false))).toBe(false);
 for(const emails of [null,[],['OWNER@example.test'],['bad'],Array(11).fill('owner@example.test')])expect(ownerApprovedBrowserLogin(fixture(true,emails))).toBe(false);
 const e=fixture();expect(approvedPreviewLoginEmail('owner@example.test',e)).toBe(true);expect(approvedPreviewLoginEmail('other@example.test',e)).toBe(false);
 expect(ownerApprovedBrowserLogin({...e,JWT_SECRET:'e'.repeat(64)})).toBe(false);
});

it('binds the acceptance schema to its signed scope and role and blocks ordinary catalog paths', () => {
 // The runner has already loaded its offline network guard. The dedicated
 // runtime correctly rejects NODE_OPTIONS inherited from that test harness.
 vi.stubEnv('NODE_OPTIONS', '');
 const schema = 'zylo_catalog_acceptance';
 const base = fixture(true, ['vendor.staging@zylo-buylo.com'], undefined, schema);
 const isolatedUrl = base.DIRECT_DATABASE_URL.replace('postgres.', 'zylo_catalog_acceptance_writer.');
 const {env,sign}=dedicatedAcceptanceFixture();
 expect(runtimeBinding(env).catalogAcceptanceSchema).toBe(schema);
 const dbHost=runtimeBinding(env).identity.database.host;
 const tls=acceptancePostgresOptions(env.DATABASE_URL,dbHost,env.ZYLO_ACCEPTANCE_DB_CA_PEM);
 expect(tls.ssl).toMatchObject({servername:dbHost,minVersion:'TLSv1.2'});
 expect(tls.ssl).not.toHaveProperty('rejectUnauthorized');
 expect(new URL(tls.connectionString).search).toBe('');
 expect(() => runtimeBinding({...env, ZYLO_PREVIEW_CATALOG_SCHEMA:undefined})).toThrow();
 expect(() => runtimeBinding({...env, ZYLO_PREVIEW_CATALOG_SCHEMA:'public'})).toThrow();
 expect(() => runtimeBinding({...env, DATABASE_URL:base.DATABASE_URL})).toThrow();
 expect(() => runtimeBinding({...env, ZYLO_PREVIEW_KEY_BINDING_PROOF:fixture().ZYLO_PREVIEW_KEY_BINDING_PROOF})).toThrow();
 expect(() => runtimeBinding({...base,DATABASE_URL:isolatedUrl,DIRECT_DATABASE_URL:isolatedUrl,ZYLO_PREVIEW_CATALOG_SCHEMA:schema})).toThrow();
 const reject=(overrides:Record<string,string|undefined>)=>expect(()=>runtimeBinding(sign({...env,...overrides}))).toThrow();
 reject({DATABASE_URL:undefined});
 reject({DATABASE_URL:env.DATABASE_URL.replace('/zylo_acceptance_300_a','/postgres')});
 reject({DATABASE_URL:env.DATABASE_URL.replace(':5432',':6543')});
 reject({SUPABASE_SERVICE_ROLE_KEY:'sb_secret_shared_staging'});
 reject({SUPABASE_URL:`https://${ref}.supabase.co`});
 reject({PGPASSWORD:'synthetic-fallback'});
 reject({ZYLO_ACCEPTANCE_STORAGE_PUT_URL:undefined});
 reject({ZYLO_ACCEPTANCE_STORAGE_PUT_URL:env.ZYLO_ACCEPTANCE_STORAGE_PUT_URL.replace('123456789012','123456789013')});
 reject({ZYLO_ACCEPTANCE_STORAGE_GET_URL:`https://${ref}.supabase.co/storage/v1/object/private/synthetic.png`});
 reject({ZYLO_ACCEPTANCE_STORAGE_GET_URL:'https://uvembydjrayvnrooyywl.supabase.co/storage/v1/object/private/synthetic.png'});
 reject({ZYLO_ACCEPTANCE_STORAGE_GET_URL:env.ZYLO_ACCEPTANCE_STORAGE_GET_URL.replace('synthetic.png','other.png')});
 reject({ZYLO_ACCEPTANCE_STORAGE_PUT_URL:env.ZYLO_ACCEPTANCE_STORAGE_GET_URL});
 reject({DATABASE_URL:env.DATABASE_URL.replace('synthetic@','uvembydjrayvnrooyywl@')});
 expect(() => runtimeBinding({...base,NEXT_PUBLIC_ZYLO_ACCEPTANCE_ONLY:'1'})).toThrow();
 for (const [name,value] of Object.entries(env)) vi.stubEnv(name,value);
 const binding = runtimeBinding(env);
 const cookie = PREVIEW_COOKIE+'='+signAdmission({policy:binding.policy,deploymentId:binding.deploymentId,fingerprint:binding.fingerprint,
  expiresAt:Date.now()+60_000,access:'read-only'},key);
 for (const pathname of ['/products','/products/id','/api/products','/api/products/id','/api/products/slug/test',
  '/api/vendors/vendor/shop','/api/orders/create','/api/admin/products','/api/vendor/inventory','/shop/vendor']) {
  expect(proxy(new NextRequest(`https://${host}${pathname}`,{headers:{cookie}})).status).toBe(404);
 }
 expect(proxy(new NextRequest(`https://${host}/api/vendor/products`,{headers:{cookie}})).headers.get('x-middleware-next')).toBe('1');
 const legacyTicket = signAdmission({policy:binding.policy,deploymentId:binding.deploymentId,fingerprint:binding.fingerprint,
  expiresAt:Date.now()+60_000},key);
 expect(proxy(new NextRequest(`https://${host}/api/vendor/products`,{headers:{'x-zylo-preview-admission':legacyTicket}})).status).toBe(503);
});
it('only same-origin JSON login passes with bound admission and explicit signed login approval',()=>{
 const e=fixture();for(const [k,v] of Object.entries(e))vi.stubEnv(k,v);
 const binding=runtimeBinding(e);const cookie=PREVIEW_COOKIE+'='+signAdmission({policy:binding.policy,deploymentId:binding.deploymentId,fingerprint:binding.fingerprint,expiresAt:Date.now()+5*60000,access:'read-only'},key);
 const request=(path='/api/auth/login',origin=`https://${host}`,type='application/json',value=cookie)=>new NextRequest(`https://${host}${path}`,{method:'POST',headers:{cookie:value,origin,'content-type':type}});
 expect(proxy(request()).headers.get('x-middleware-next')).toBe('1');
 for(const path of ['/api/products','/api/auth/signup','/api/auth/resend-otp','/api/auth/reset-password','/api/auth/login/'])expect(proxy(request(path)).status).toBe(503);
 expect(proxy(request('/api/auth/login','https://other.invalid')).status).toBe(503);
 expect(proxy(request('/api/auth/login',`https://${host}`,'text/plain')).status).toBe(503);
 expect(proxy(request('/api/auth/login',`https://${host}`,'application/json','')).status).toBe(503);
 vi.stubEnv('ZYLO_PREVIEW_KEY_BINDING_PROOF',fixture(false).ZYLO_PREVIEW_KEY_BINDING_PROOF);expect(proxy(request()).status).toBe(503);
 expect(fetch).not.toHaveBeenCalled();
});
