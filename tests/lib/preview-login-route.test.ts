import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const m=vi.hoisted(()=>{
 process.env.DATABASE_URL='postgresql://synthetic.invalid/synthetic';
 return {find:vi.fn(),update:vi.fn(),password:vi.fn(),sign:vi.fn(),email:vi.fn(),setCookies:vi.fn(),allow:vi.fn(),admit:vi.fn()};
});
vi.mock('../../lib/prisma',()=>({prisma:{user:{findUnique:m.find,update:m.update}}}));
vi.mock('../../lib/auth',()=>({verifyPassword:m.password,signToken:m.sign}));
vi.mock('../../lib/email',()=>({sendOtpEmail:m.email}));
vi.mock('../../lib/session-cookies',()=>({setAuthCookies:m.setCookies}));
vi.mock('../../lib/local-sqlite-auth',()=>({shouldUseLocalSqliteAuth:()=>false,findLocalLoginUserByEmail:vi.fn(),getLocalPasswordHash:vi.fn()}));
vi.mock('../../lib/preview-policy',()=>({isGuardedPreview:()=>true,approvedPreviewLoginEmail:m.allow}));
vi.mock('../../lib/preview-request',()=>({assertPreviewDataAccess:m.admit}));
import { POST } from '../../app/api/auth/login/route';
import { consumePreviewLoginSecurityWrite } from '../../lib/preview-login-security';
const user={id:'synthetic-user',email:'owner@example.test',password:'synthetic-hash',name:'Synthetic',role:'ADMIN',emailVerified:true,failedLoginAttempts:0,lockedUntil:null,vendorProfile:null};
function request(expectedRole='ADMIN') { return new NextRequest('https://zylo-buylo-synthetic.vercel.app/api/auth/login',
 {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:user.email,password:'synthetic-password',expectedRole})}); }
beforeEach(()=>{
 vi.stubEnv('JWT_SECRET','synthetic-only-key');
 vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('OFFLINE_NETWORK_FORBIDDEN'));
 m.find.mockResolvedValue({...user});m.password.mockResolvedValue(true);m.sign.mockReturnValue('synthetic-session');m.allow.mockReturnValue(true);m.admit.mockResolvedValue('read-only');
 m.update.mockImplementation(async(args:unknown)=>{expect(consumePreviewLoginSecurityWrite('User','update',args)).toBe(true);return user;});
});
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();vi.clearAllMocks();});
it('approved verified login only resets security counters and sets a session',async()=>{
 const r=await POST(request());expect(r.status).toBe(200);expect(m.update).toHaveBeenCalledExactlyOnceWith({where:{id:user.id},data:{failedLoginAttempts:0,lockedUntil:null}});
 expect(m.sign).toHaveBeenCalledWith({userId:user.id,role:'ADMIN'});expect(m.setCookies).toHaveBeenCalledOnce();expect(m.email).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();
});
it('unapproved account is rejected before querying the user',async()=>{
 m.allow.mockReturnValue(false);expect((await POST(request())).status).toBe(403);expect(m.find).not.toHaveBeenCalled();expect(m.update).not.toHaveBeenCalled();expect(m.sign).not.toHaveBeenCalled();
});
it('unverified account stops without OTP, email, mutation or password check',async()=>{
 m.find.mockResolvedValue({...user,emailVerified:false});expect((await POST(request())).status).toBe(403);expect(m.password).not.toHaveBeenCalled();expect(m.update).not.toHaveBeenCalled();expect(m.email).not.toHaveBeenCalled();expect(m.sign).not.toHaveBeenCalled();
});
it('invalid password preserves security-counter lockout and never signs in',async()=>{
 m.find.mockResolvedValue({...user,failedLoginAttempts:4});m.password.mockResolvedValue(false);expect((await POST(request())).status).toBe(401);
 expect(m.update).toHaveBeenCalledExactlyOnceWith({where:{id:user.id},data:{failedLoginAttempts:5,lockedUntil:expect.any(Date)}});expect(m.sign).not.toHaveBeenCalled();
});
it('locked account stops before password verification or mutation',async()=>{
 m.find.mockResolvedValue({...user,lockedUntil:new Date(Date.now()+60000)});expect((await POST(request())).status).toBe(423);expect(m.password).not.toHaveBeenCalled();expect(m.update).not.toHaveBeenCalled();expect(m.sign).not.toHaveBeenCalled();
});
it('role mismatch cannot issue a session or update counters',async()=>{
 expect((await POST(request('VENDOR'))).status).toBe(403);expect(m.sign).not.toHaveBeenCalled();expect(m.update).not.toHaveBeenCalled();
});
it('missing account never creates one or signs in',async()=>{
 m.find.mockResolvedValue(null);expect((await POST(request())).status).toBe(401);expect(m.update).not.toHaveBeenCalled();expect(m.email).not.toHaveBeenCalled();expect(m.sign).not.toHaveBeenCalled();
});
