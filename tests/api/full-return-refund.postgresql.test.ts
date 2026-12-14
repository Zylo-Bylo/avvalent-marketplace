import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';import {createRequire} from 'node:module';
import {beforeAll,afterAll,it,expect,describe,vi} from 'vitest';
import {PrismaClient} from '@prisma/client';import {PrismaPg} from '@prisma/adapter-pg';
import {quoteCommercialOrder,type CommercialPolicy} from '@/lib/commercial-policy';
const m=vi.hoisted(()=>({client:null as any,user:'cap-customer'}));
vi.mock('@/lib/session-cookies',()=>({getAuthSession:async()=>({userId:m.user,role:'CUSTOMER'})}));
vi.mock('@/lib/prisma',()=>({prisma:new Proxy({}, {get(_t,k){const v=m.client[k];return typeof v==='function'?v.bind(m.client):v;}})}));
import {POST} from '@/app/api/orders/[id]/after-sale-quote/route';
import {readFullReturnPayment} from '@/lib/full-return-payment';
const require=createRequire(import.meta.url),{Client}=require('pg');
const cfg={host:'127.0.0.1',port:55521,database:'pickup_cap_20261202',connectionTimeoutMillis:5000};
const owner=new Client({...cfg,user:'cap_owner'}),db=new PrismaClient({adapter:new PrismaPg({...cfg,user:'cap_reader',options:'-c default_transaction_read_only=on'})});
const receipt:any={scope:'Actual exported POST -> real PrismaPg Order read -> actual saved PaymentOrderBinding read -> quoteFullReturn. Only session identity mocked.',checks:[],snapshotsUnchanged:false};
const fixtures=new Map<string,{P:number;D:number;fault:'CUSTOMER_CHOICE'|'VENDOR_FAULT'}>();let before='';
const digest=async()=>createHash('sha256').update(JSON.stringify((await owner.query(`SELECT 'order' AS source,id, jsonb_build_object('total',"totalAmount",'status',status,'paymentId',"paymentId",'snapshot',"commercialSnapshot") AS data FROM "Order" UNION ALL SELECT 'binding',"orderId",to_jsonb(b)-'orderId' FROM "PaymentOrderBinding" b UNION ALL SELECT 'attempt',id,to_jsonb(a)-'id' FROM "PaymentAttempt" a ORDER BY source,id`)).rows)).digest('hex');
const addCheck=(name:string,data:any)=>receipt.checks.push({name,...data});
async function fixture(id:string,P:number,D:number,reverse:number|null=241.90,proof=true,mismatch=false,allocation=true){
 const p:CommercialPolicy={version:'synthetic-cap-fixture',effectiveAt:'2026-01-01T00:00:00Z',vendorId:'cap-vendor',productId:'synthetic-product',customerPrice:500,vendorBaseGstInclusive:100,packaging:6,commission:10,commissionGstPercent:null,freeDeliveryThreshold:D?1000:100,paidForwardDelivery:60,reversePickup:reverse,replacementDelivery:null};
 const snapshot={...quoteCommercialOrder('cap-vendor',[{productId:p.productId,variantId:null,quantity:1,policy:p}]),customerPaymentAllocation:{schemaVersion:1,currency:'INR',productPaidAfterCoupon:P,deliveryPaid:D}};
 if(!allocation)delete (snapshot as any).customerPaymentAllocation;
 const amount=Math.round((P+D)*100),payment='pay-synthetic-'+id,attempt='attempt-'+id,control='control-'+id;
 await owner.query('INSERT INTO "Order" (id,"userId","vendorId","totalAmount",status,"paymentMethod","paymentId","commercialSnapshot","updatedAt") VALUES ($1,\'cap-customer\',\'cap-vendor\',$2,\'DELIVERED\',\'RAZORPAY\',$3,$4::jsonb,CURRENT_TIMESTAMP)',[id,(amount+(mismatch?1:0))/100,payment,JSON.stringify(snapshot)]);
 if(proof){
  await owner.query('INSERT INTO "Order" (id,"userId","vendorId","totalAmount",status,"paymentMethod","paymentId","updatedAt") VALUES ($1,\'cap-customer\',\'cap-vendor\',0.01,\'PAID\',\'RAZORPAY\',$2,CURRENT_TIMESTAMP)',[control,payment]);
  await owner.query('INSERT INTO "PaymentAttempt" (id,provider,"providerOrderId","paymentId",amount,currency,status) VALUES ($1,\'RAZORPAY\',$2,$3,$4,\'INR\',\'PAID\')',[attempt,'provider-synthetic-'+id,payment,amount+1]);
  await owner.query('INSERT INTO "PaymentOrderBinding" ("orderId","attemptId",amount) VALUES ($1,$2,$3),($4,$2,1)',[id,attempt,amount,control]);
 }
}
const request=(id:string,fault:string,extra={})=>POST(new Request('http://127.0.0.1/api/orders/'+id+'/after-sale-quote',{method:'POST',body:JSON.stringify({kind:'RETURN',fault,quantities:[1],...extra})}),{params:Promise.resolve({id})});
describe.skipIf(process.env.PICKUP_CAP_LOCAL_PG!=='1')('real stored full-return route PostgreSQL',()=>{
 beforeAll(async()=>{
  await owner.connect();m.client=db;
  const identity=await db.$queryRawUnsafe<any[]>('SELECT current_user AS role,current_setting(\'transaction_read_only\') AS readonly');expect(identity[0]).toEqual({role:'cap_reader',readonly:'on'});receipt.identity=identity[0];
  receipt.roleGuard=(await owner.query("SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname='cap_reader'")).rows[0];expect(receipt.roleGuard).toEqual({rolsuper:false,rolbypassrls:false});
  for(const D of [0,60])for(const P of [0,59.99,60,60.01])for(const fault of ['CUSTOMER_CHOICE','VENDOR_FAULT'] as const){const id=`cap-${D}-${P}-${fault}`;await fixture(id,P,D);fixtures.set(id,{P,D,fault});}
  for(const [id,reverse]of [['cost-zero',0],['cost-high',999],['cost-null',null]] as const)await fixture(id,59.99,60,reverse);
  await fixture('missing-paid-proof',59.99,60,60,false);await fixture('mismatched-paid-total',59.99,60,60,true,true);
  await fixture('no-allocation-discounted',59.99,60,60,true,false,false);await fixture('old-no-discount',500,60,60,true,false,false);await fixture('delivery-discounted',500,40);
  before=await digest();
 });
 afterAll(async()=>{const after=await digest();receipt.beforeSHA256=before;receipt.afterSHA256=after;receipt.snapshotsUnchanged=before===after;await Promise.allSettled([db.$disconnect(),owner.end()]);fs.writeFileSync(path.join(process.env.PICKUP_CAP_OUTPUT!,'database-evidence.json'),JSON.stringify(receipt,null,2),{flag:'wx'});expect(after).toBe(before);});
 it('reads the actual per-order paid proof',async()=>{const proof=await readFullReturnPayment('cost-zero');expect(proof).toMatchObject({orderId:'cost-zero',currency:'INR',status:'PAID'});receipt.proofTypes=proof?{orderAmount:typeof proof.orderAmount,attemptAmount:typeof proof.attemptAmount,boundTotal:typeof proof.boundTotal}:null;});
 for(const D of [0,60])for(const [P,U,R]of [[0,0,0],[59.99,59.99,0],[60,60,0],[60.01,60,0.01]])for(const fault of ['CUSTOMER_CHOICE','VENDOR_FAULT'] as const){
  it(`stored ${fault} P=${P} D=${D}`,async()=>{
   const id=`cap-${D}-${P}-${fault}`,r=await request(id,fault),body=await r.json();if(r.status!==200)addCheck('FAIL '+id,{status:r.status,error:body.error});expect(r.status,body.error).toBe(200);
   const expected={customerPaidProductAmount:P,customerPickupDeduction:fault==='CUSTOMER_CHOICE'?U:0,customerProductRefund:fault==='CUSTOMER_CHOICE'?R:P,originalDeliveryRefund:fault==='VENDOR_FAULT'?D:0,originalDeliveryRetained:fault==='CUSTOMER_CHOICE'?D:0,customerTotalRefund:fault==='CUSTOMER_CHOICE'?R:Math.round((P+D)*100)/100,gstCreditNote:'FINANCE_PENDING',settlementPosting:'BLOCKED_PENDING_FINANCE_MAPPING'};
   expect(body).toMatchObject({scenarioOnly:true,approved:false,quote:expected});addCheck(id,{status:200,expected,actual:body.quote});
  });
 }
 it('courier changes, missing cost and client-spoofed P do not alter deduction',async()=>{
  for(const id of ['cost-zero','cost-high','cost-null']){const r=await request(id,'CUSTOMER_CHOICE',{customerPaidProductAmount:9999,pickupDeduction:0,refund:9999,courierBill:9000,coupon:0});const b=await r.json();expect(r.status).toBe(200);expect(b.quote).toMatchObject({customerPaidProductAmount:59.99,customerPickupDeduction:59.99,customerTotalRefund:0});addCheck(id,{status:r.status,actual:b.quote});}
 });
 it.each(['missing-paid-proof','mismatched-paid-total','no-allocation-discounted'])('fails closed on %s',async id=>{const r=await request(id,'CUSTOMER_CHOICE');expect(r.status).toBe(409);addCheck(id,{status:r.status});});
 it('reopens an unchanged no-discount v1 snapshot with exact paid amount',async()=>{const r=await request('old-no-discount','CUSTOMER_CHOICE'),b=await r.json();expect(r.status,b.error).toBe(200);expect(b.quote).toMatchObject({customerPaidProductAmount:500,customerProductRefund:440,originalDeliveryRetained:60});addCheck('legacy-exact-match',{status:r.status,actual:b.quote});});
 it('uses the explicitly saved collected delivery, not the original gross charge',async()=>{for(const fault of ['CUSTOMER_CHOICE','VENDOR_FAULT']){const r=await request('delivery-discounted',fault),b=await r.json();expect(r.status,b.error).toBe(200);expect(b.quote).toMatchObject({customerPaidProductAmount:500,originalDeliveryRefund:fault==='VENDOR_FAULT'?40:0,originalDeliveryRetained:fault==='CUSTOMER_CHOICE'?40:0,customerTotalRefund:fault==='VENDOR_FAULT'?540:440});}addCheck('saved-delivery-allocation',{status:200});});
 it('enforces order ownership before exposing payment allocation',async()=>{m.user='stranger';const r=await request('cost-zero','CUSTOMER_CHOICE');expect(r.status).toBe(404);m.user='cap-customer';addCheck('ownership',{status:r.status});});
});
