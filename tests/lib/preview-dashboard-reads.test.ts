import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const m=vi.hoisted(()=>({vendor:vi.fn(),orders:vi.fn(),count:vi.fn(),ensure:vi.fn(),snapshot:vi.fn(),cookie:vi.fn(),verify:vi.fn(),guarded:true,admit:vi.fn()}));
vi.mock('../../lib/prisma',()=>({prisma:{vendor:{findUnique:m.vendor},order:{findMany:m.orders,count:m.count}}}));
vi.mock('next/headers',()=>({cookies:async()=>({get:m.cookie})}));
vi.mock('../../lib/auth',()=>({verifyToken:m.verify}));
vi.mock('../../lib/trust',()=>({ensureTrustTables:m.ensure,getOrderTrustSnapshot:m.snapshot}));
vi.mock('../../lib/preview-policy',()=>({isGuardedPreview:()=>m.guarded}));
vi.mock('../../lib/preview-request',()=>({assertPreviewDataAccess:m.admit}));
import { GET } from '../../app/api/vendor/orders/route';
beforeEach(()=>{m.guarded=true;m.cookie.mockReturnValue({value:'synthetic-session'});m.verify.mockReturnValue({userId:'synthetic-user'});m.vendor.mockResolvedValue({id:'synthetic-vendor',status:'APPROVED'});m.orders.mockResolvedValue([{id:'synthetic-order'}]);m.count.mockResolvedValue(1);m.snapshot.mockResolvedValue({verification:null});m.admit.mockResolvedValue('read-only');});
afterEach(()=>vi.clearAllMocks());
it('approved read-only Preview reads existing orders without DDL or raw trust queries',async()=>{
 const response=await GET(new NextRequest('https://synthetic.vercel.app/api/vendor/orders'));const body=await response.json();
 expect(response.status).toBe(200);expect(body.orders[0].id).toBe('synthetic-order');expect(body.orders[0].trust).toBeNull();expect(body.trustDataStatus).toBe('UNAVAILABLE_IN_READ_ONLY_PREVIEW');
 expect(m.ensure).not.toHaveBeenCalled();expect(m.snapshot).not.toHaveBeenCalled();
});
it('existing non-Preview workflow retains its trust behavior',async()=>{
 m.guarded=false;const response=await GET(new NextRequest('https://synthetic.invalid/api/vendor/orders'));expect(response.status).toBe(200);expect(m.ensure).toHaveBeenCalledOnce();expect(m.snapshot).toHaveBeenCalledWith('synthetic-order');expect(m.admit).not.toHaveBeenCalled();
});
it('does not query orders for an unapproved Vendor',async()=>{
 m.vendor.mockResolvedValue({id:'synthetic-vendor',status:'PENDING'});expect((await GET(new NextRequest('https://synthetic.vercel.app/api/vendor/orders'))).status).toBe(403);expect(m.orders).not.toHaveBeenCalled();expect(m.ensure).not.toHaveBeenCalled();
});
