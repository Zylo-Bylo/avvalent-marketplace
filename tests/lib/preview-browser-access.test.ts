import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST } from '../../app/api/internal/preview-access/route';
import { admittedRequest, admissionFromHeaders, PREVIEW_COOKIE, runtimeBinding, runtimeFieldStatus, signAdmission } from '../../lib/preview-policy';
import { proxy } from '../../proxy';
import { createHmac } from 'node:crypto';

const host = 'zylo-buylo-synthetic.vercel.app', ref = 'tltcnxuhrqweyxpxjdtd', key = 'a'.repeat(64);
const jwt = (role: string) => 'synthetic.' + Buffer.from(JSON.stringify({ ref, role })).toString('base64url') + '.synthetic';
function env() { return { VERCEL_ENV:'preview', ZYLO_PREVIEW_GUARD:'1', VERCEL_URL:host, VERCEL_PROJECT_ID:'prj_KYyr0ldIdiNLThhyCVq1jDAQRfxY',
 VERCEL_DEPLOYMENT_ID:'dpl_synthetic', ZYLO_PREVIEW_TEAM_ID:'team_u65NXxpRF4RdmU2jgzLMTlnm', ZYLO_PREVIEW_SOURCE_COMMIT:'8'.repeat(40), ZYLO_PREVIEW_ATTESTATION_KEY:key,
 DATABASE_URL:`postgresql://postgres.${ref}:synthetic-password@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=verify-full`,
 DIRECT_DATABASE_URL:`postgresql://postgres:synthetic-password@db.${ref}.supabase.co:5432/postgres?sslmode=verify-full`,
 SUPABASE_URL:`https://${ref}.supabase.co`, NEXT_PUBLIC_SUPABASE_URL:`https://${ref}.supabase.co`, SUPABASE_SERVICE_ROLE_KEY:jwt('service_role'), NEXT_PUBLIC_SUPABASE_ANON_KEY:jwt('anon') }; }
function ticket(expiresAt = Date.now()+5*60000) { const b=runtimeBinding(env());return signAdmission({policy:b.policy,deploymentId:b.deploymentId,fingerprint:b.fingerprint,expiresAt},key); }
function request(body: unknown, origin = `https://${host}`) { return new NextRequest(`https://${host}/api/internal/preview-access`,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)}); }
beforeEach(()=>{ for(const [k,v] of Object.entries(env()))vi.stubEnv(k,v);vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('OFFLINE_NETWORK_FORBIDDEN')); });
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();});
describe('protected read-only browser access',()=>{
 it('bootstrap contains no ticket, uses fragment and immediately clears it',async()=>{
  const response=await GET(new NextRequest(`https://${host}/api/internal/preview-access`));const html=await response.text();
  expect(response.status).toBe(200);expect(html).toContain('location.hash');expect(html).toContain('history.replaceState');expect(html).not.toContain(key);
  expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");expect(response.headers.get('referrer-policy')).toBe('no-referrer');
 });
 it('valid verified ticket creates a secure HttpOnly host-only session',async()=>{
  const value=ticket(),r=await POST(request({ticket:value}));expect(r.status).toBe(200);
  const cookie=r.headers.get('set-cookie')!;expect(cookie).toContain(PREVIEW_COOKIE+'=');expect(cookie).toContain('HttpOnly');expect(cookie).toContain('Secure');expect(cookie.toLowerCase()).toContain('samesite=strict');expect(cookie).not.toContain('Domain=');
  expect(await r.text()).not.toContain(value);expect(fetch).not.toHaveBeenCalled();
 });
 it.each([undefined,'forged',ticket(Date.now()-1000),ticket(Date.now()+16*60000)])('rejects missing/forged/expired/too-long ticket',async value=>expect((await POST(request({ticket:value}))).status).toBe(403));
 it('rejects cross-origin activation and oversized body',async()=>{
  expect((await POST(request({ticket:ticket()},'https://other.invalid'))).status).toBe(403);
  expect((await POST(request({ticket:'x'.repeat(5000)}))).status).toBe(403);
 });
 it('rejects changed DB binding, Production context and aliases',async()=>{
  const value=ticket();vi.stubEnv('DATABASE_URL',env().DATABASE_URL.replace(ref,'uvembydjrayvnrooyywl'));expect((await POST(request({ticket:value}))).status).toBe(403);
  vi.stubEnv('VERCEL_ENV','production');expect((await GET(new NextRequest(`https://${host}/api/internal/preview-access`))).status).toBe(404);
  vi.stubEnv('VERCEL_ENV','preview');expect((await GET(new NextRequest('https://alias.vercel.app/api/internal/preview-access'))).status).toBe(404);
 });
 it('browser cookie admits GET but blocks application POST',()=>{
  const cookie=PREVIEW_COOKIE+'='+ticket();const get=new NextRequest(`https://${host}/products`,{headers:{cookie}});
  expect(proxy(get).headers.get('x-middleware-next')).toBe('1');
  expect(proxy(new NextRequest(`https://${host}/api/products`,{method:'POST',headers:{cookie}})).status).toBe(503);
  expect(proxy(new NextRequest(`https://${host}/products`)).status).toBe(503);
 });
 it('rejects duplicate cookie and does not override an explicit invalid header',()=>{
  const value=ticket();expect(admissionFromHeaders(new Headers({cookie:`${PREVIEW_COOKIE}=${value}; ${PREVIEW_COOKIE}=${value}`}))).toBeNull();
  expect(admittedRequest(admissionFromHeaders(new Headers({cookie:`${PREVIEW_COOKIE}=${value}`,'x-zylo-preview-admission':'bad'})),env())).toBe(false);
 });
 it('field diagnostics pinpoint missing/invalid inputs without exposing secrets',()=>{
  const values={...env(),DATABASE_URL:'not-a-url-synthetic-secret'};delete (values as Record<string,string>).ZYLO_PREVIEW_TEAM_ID;
  const result=runtimeFieldStatus(values);expect(result.fields.DATABASE_URL.valid).toBe(false);expect(result.fields.ZYLO_PREVIEW_TEAM_ID.missing).toBe(true);
  const text=JSON.stringify(result);for(const value of [key,'synthetic-secret',jwt('service_role'),'postgresql://'])expect(text).not.toContain(value);
  expect(result.productionExclusion).toBe('UNVERIFIED');expect(fetch).not.toHaveBeenCalled();
 });
 it('modern keys require a signed proof tied to exact active keys and Staging',()=>{
  const e={...env(),SUPABASE_SERVICE_ROLE_KEY:'sb_secret_synthetic_private',NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_synthetic_public',ZYLO_PREVIEW_KEY_BINDING_PROOF:''};
  expect(()=>runtimeBinding(e)).toThrow();
  const claims={project:ref,team:e.ZYLO_PREVIEW_TEAM_ID,appProject:e.VERCEL_PROJECT_ID,sourceCommit:e.ZYLO_PREVIEW_SOURCE_COMMIT,method:'STAGING_AUTH_SETTINGS_200',expiresAt:Date.now()+30*60000};
  const proof=(data=claims)=>{const b=Buffer.from(JSON.stringify(data)).toString('base64url');return b+'.'+createHmac('sha256',key).update(b).update('\0').update(e.SUPABASE_SERVICE_ROLE_KEY).update('\0').update(e.NEXT_PUBLIC_SUPABASE_ANON_KEY).digest('base64url');};
  e.ZYLO_PREVIEW_KEY_BINDING_PROOF=proof();expect(runtimeBinding(e).verdict).toBe('STAGING_MATCH');
  for(const changed of [{...e,SUPABASE_SERVICE_ROLE_KEY:'sb_secret_changed'},{...e,ZYLO_PREVIEW_ATTESTATION_KEY:'b'.repeat(64)},
    {...e,ZYLO_PREVIEW_KEY_BINDING_PROOF:proof({...claims,project:'uvembydjrayvnrooyywl'})},
    {...e,ZYLO_PREVIEW_KEY_BINDING_PROOF:proof({...claims,expiresAt:Date.now()-1})},
    {...e,ZYLO_PREVIEW_KEY_BINDING_PROOF:proof({...claims,expiresAt:Date.now()+8*24*60*60000})}])expect(()=>runtimeBinding(changed)).toThrow();
  expect(JSON.stringify(runtimeBinding(e))).not.toContain(e.SUPABASE_SERVICE_ROLE_KEY);expect(fetch).not.toHaveBeenCalled();
 });
 it('plain protected browser URL gets a short read-only session only with signed Owner approval',async()=>{
  const e={...env(),SUPABASE_SERVICE_ROLE_KEY:'sb_secret_synthetic_private',NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_synthetic_public'};
  const claims={project:ref,team:e.ZYLO_PREVIEW_TEAM_ID,appProject:e.VERCEL_PROJECT_ID,sourceCommit:e.ZYLO_PREVIEW_SOURCE_COMMIT,method:'STAGING_AUTH_SETTINGS_200',expiresAt:Date.now()+24*60*60000,browserReadOnlyApproved:true};
  const b=Buffer.from(JSON.stringify(claims)).toString('base64url');const proof=b+'.'+createHmac('sha256',key).update(b).update('\0').update(e.SUPABASE_SERVICE_ROLE_KEY).update('\0').update(e.NEXT_PUBLIC_SUPABASE_ANON_KEY).digest('base64url');
  for(const [name,value] of Object.entries({...e,ZYLO_PREVIEW_KEY_BINDING_PROOF:proof}))vi.stubEnv(name,value);
  expect(proxy(new NextRequest(`https://${host}/products`)).headers.get('location')).toBe(`https://${host}/api/internal/preview-access`);
  const response=await GET(new NextRequest(`https://${host}/api/internal/preview-access`));
  expect(response.status).toBe(303);expect(response.headers.get('location')).toBe(`https://${host}/products`);
  const cookie=response.headers.get('set-cookie')!;expect(cookie).toContain('Max-Age=840');expect(cookie).toContain('HttpOnly');expect(cookie).toContain('Secure');
  expect(proxy(new NextRequest(`https://${host}/api/products`,{method:'POST',headers:{cookie:cookie.split(';')[0]}})).status).toBe(503);
  expect(proxy(new NextRequest(`https://${host}/api/products`,{method:'POST',headers:{'x-zylo-preview-admission':cookie.split(';')[0].split('=')[1]}})).status).toBe(503);
  vi.stubEnv('ZYLO_PREVIEW_KEY_BINDING_PROOF',proof+'tampered');expect(proxy(new NextRequest(`https://${host}/products`)).status).toBe(503);
 });
});
