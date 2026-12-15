import {beforeEach,it,expect,vi} from 'vitest';
import {quoteCommercialOrder,type CommercialPolicy} from '@/lib/commercial-policy';
const m=vi.hoisted(()=>({session:vi.fn(),admin:vi.fn(),findUnique:vi.fn(),update:vi.fn(),raw:vi.fn(),execute:vi.fn(),tables:vi.fn(),adjust:vi.fn()}));
vi.mock('@/lib/session-cookies',()=>({getAuthSession:m.session}));
vi.mock('@/lib/admin-auth',()=>({requireAdminApiUser:async()=>({user:await m.admin(),response:null})}));
vi.mock('@/lib/prisma',()=>({prisma:{order:{findUnique:m.findUnique,update:m.update},$queryRaw:m.raw,$executeRaw:m.execute,$transaction:async(cb:(tx:unknown)=>unknown)=>cb({order:{findUnique:m.findUnique,update:m.update},$queryRaw:m.raw,$executeRaw:m.execute})}}));

vi.mock('@/lib/payouts',()=>({applyRefundAdjustment:m.adjust}));
import {POST} from '@/app/api/orders/[id]/after-sale-quote/route';
import {PATCH} from '@/app/api/admin/refunds/[id]/route';
const p:CommercialPolicy={version:'synthetic-v1',effectiveAt:'2026-01-01T00:00:00Z',vendorId:'v',productId:'p',customerPrice:370,vendorBaseGstInclusive:160,packaging:8,commission:16,commissionGstPercent:null,freeDeliveryThreshold:1000,paidForwardDelivery:60,reversePickup:60,replacementDelivery:60};
const saved=quoteCommercialOrder('v',[{productId:'p',variantId:null,quantity:7,policy:p}]);
beforeEach(()=>{vi.clearAllMocks();m.session.mockResolvedValue({userId:'customer',role:'CUSTOMER'});m.admin.mockResolvedValue({id:'admin'});m.findUnique.mockResolvedValue({userId:'customer',commercialSnapshot:saved});m.raw.mockImplementation(async(q:TemplateStringsArray)=>q.join('').includes('FROM "ReturnRefundRequest"')?[{id:'r',orderId:'o',status:'PENDING'}]:[]);});
const request=()=>new Request('http://localhost',{method:'POST',body:JSON.stringify({kind:'EXCHANGE',fault:'CUSTOMER_CHOICE',quantities:[1]})});
it('quotes 120 from saved free-delivery order, no writes or hidden vendor amounts',async()=>{const r=await POST(request(),{params:Promise.resolve({id:'o'})});expect(r.status).toBe(200);const body=await r.json();expect(body).toMatchObject({approved:false,scenarioOnly:true,quote:{customerCourierCharge:120,originalFreeDeliveryWaivesAfterSale:false}});expect(body.quote).not.toHaveProperty('marketplaceFeeReversal');expect(m.update).not.toHaveBeenCalled();expect(m.execute).not.toHaveBeenCalled();});
it('rejects cross-customer quote access',async()=>{m.session.mockResolvedValue({userId:'stranger',role:'CUSTOMER'});expect((await POST(request(),{params:Promise.resolve({id:'o'})})).status).toBe(404);});
it('rejects legacy orders without saved policy rather than repricing them',async()=>{m.findUnique.mockResolvedValue({userId:'customer',commercialSnapshot:null});expect((await POST(request(),{params:Promise.resolve({id:'o'})})).status).toBe(409);});
it.each(['REFUND_PENDING','REFUNDED'])('blocks legacy refund posting for policy order: %s',async status=>{const r=await PATCH(new Request('http://localhost',{method:'PATCH',body:JSON.stringify({status})}),{params:Promise.resolve({id:'r'})});expect(r.status).toBe(409);expect(m.execute).not.toHaveBeenCalled();expect(m.update).not.toHaveBeenCalled();expect(m.adjust).not.toHaveBeenCalled();});
