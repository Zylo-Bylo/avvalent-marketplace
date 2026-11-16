import {it,expect,describe} from 'vitest';
import {quoteCommercialOrder,type CommercialPolicy} from '@/lib/commercial-policy';
import {createExchangeDocument,transitionExchange,canReadExchange,type ExchangeRecord} from '@/lib/exchange-workflow';
import {sameOriginExchangeRequest} from '@/lib/exchange-http';
const policy:CommercialPolicy={version:'synthetic',effectiveAt:'2026-01-01T00:00:00Z',vendorId:'v',productId:'p',customerPrice:370,vendorBaseGstInclusive:160,packaging:8,commission:16,commissionGstPercent:null,freeDeliveryThreshold:1000,paidForwardDelivery:60,reversePickup:60,replacementDelivery:60};
const snapshot=quoteCommercialOrder('v',[{productId:'p',variantId:'variant',quantity:7,policy}]);
const customer={id:'c',role:'CUSTOMER'},admin={id:'a',role:'ADMIN'},vendor={id:'u',role:'VENDOR',vendorId:'v'};
function row(fault='CUSTOMER_CHOICE'):ExchangeRecord{return{id:'e',orderId:'o',userId:'c',vendorId:'v',status:'REQUESTED',version:1,document:createExchangeDocument({snapshot,fingerprint:'saved',fault,quantities:[1],reason:'Synthetic exchange reason',chargesAccepted:true})};}
function next(r:ExchangeRecord,actor:typeof customer,data:Record<string,unknown>){const change=transitionExchange(r,actor,{version:r.version,...data});return{...r,...change,version:r.version+1};}
describe.each(['CUSTOMER_CHOICE','VENDOR_FAULT'])('%s exchange',fault=>{
 it('finishes in order, charges both legs without waiving original free delivery',()=>{
  let r=row(fault);const before=JSON.stringify(snapshot);expect(r.document.charges).toMatchObject({reversePickup:60,replacementDelivery:60,total:120,payer:fault==='CUSTOMER_CHOICE'?'CUSTOMER':'VENDOR',originalFreeDelivery:true});
  r=next(r,admin,{action:'APPROVE',note:'Synthetic evidence reviewed'});
  expect(()=>next(r,vendor,{action:'BOOK_PICKUP',carrier:'Synthetic',tracking:'P',reference:'P-book'})).toThrow('charges');
  r=fault==='CUSTOMER_CHOICE'?next(r,admin,{action:'RECORD_COURIER_PAYMENT',amount:120,reference:'synthetic-receipt'}):next(r,vendor,{action:'ACKNOWLEDGE_VENDOR_CHARGES'});
  r=next(r,vendor,{action:'BOOK_PICKUP',carrier:'Synthetic',tracking:'P',reference:'P-book'});
  r=next(r,vendor,{action:'CONFIRM_PICKUP',reference:'picked-up-proof'});
  expect(()=>next(r,vendor,{action:'DISPATCH_REPLACEMENT',carrier:'Synthetic',tracking:'R',reference:'R-dispatch'})).toThrow('quality check');
  r=next(r,vendor,{action:'RECORD_RETURN_QC',disposition:'QUARANTINE',note:'Synthetic returned goods quarantined'});
  r=next(r,vendor,{action:'DISPATCH_REPLACEMENT',carrier:'Synthetic',tracking:'R',reference:'R-dispatch'});
  r=next(r,vendor,{action:'CONFIRM_REPLACEMENT_DELIVERY',reference:'delivered-proof'});
  expect(()=>next(r,vendor,{action:'COMPLETE'})).toThrow('Customer');
  r=next(r,customer,{action:'COMPLETE'});expect(r.status).toBe('COMPLETED');expect(JSON.stringify(snapshot)).toBe(before);
  expect(()=>next(r,customer,{action:'COMPLETE'})).toThrow();
 });
});
it('requires explicit charge acceptance',()=>expect(()=>createExchangeDocument({snapshot,fingerprint:'x',fault:'CUSTOMER_CHOICE',quantities:[1],reason:'synthetic reason',chargesAccepted:false})).toThrow());
it('rejects over-quantity, missing rates and wrong responsibility',()=>{for(const fault of ['unknown',null])expect(()=>createExchangeDocument({snapshot,fingerprint:'x',fault,quantities:[1],reason:'synthetic reason',chargesAccepted:true})).toThrow();expect(()=>createExchangeDocument({snapshot,fingerprint:'x',fault:'CUSTOMER_CHOICE',quantities:[8],reason:'synthetic reason',chargesAccepted:true})).toThrow();});
it('rejects other customers/vendors and forged versions',()=>{const r=row();expect(canReadExchange(r,{id:'stranger',role:'CUSTOMER'})).toBe(false);expect(canReadExchange(r,{id:'stranger',role:'VENDOR',vendorId:'other'})).toBe(false);expect(()=>transitionExchange(r,admin,{action:'APPROVE',version:0,note:'synthetic reviewed'})).toThrow('changed');expect(()=>next(r,customer,{action:'APPROVE',note:'synthetic reviewed'})).toThrow('Admin');});
it('does not allow dispatch or completion before prerequisite stages',()=>{expect(()=>next(row(),vendor,{action:'DISPATCH_REPLACEMENT',carrier:'X',tracking:'X',reference:'X'})).toThrow('PICKED_UP');expect(()=>next(row(),customer,{action:'COMPLETE'})).toThrow('REPLACEMENT_DELIVERED');});
it('requires exact two-leg payment and cannot record twice',()=>{let r=next(row(),admin,{action:'APPROVE',note:'synthetic reviewed'});expect(()=>next(r,admin,{action:'RECORD_COURIER_PAYMENT',amount:60,reference:'only-one-leg'})).toThrow('both');r=next(r,admin,{action:'RECORD_COURIER_PAYMENT',amount:120,reference:'both-legs'});expect(()=>next(r,admin,{action:'RECORD_COURIER_PAYMENT',amount:120,reference:'duplicate'})).toThrow('already');});
it('rejects missing tracking and can reject a request terminally',()=>{let r=next(row('VENDOR_FAULT'),admin,{action:'APPROVE',note:'synthetic reviewed'});r=next(r,vendor,{action:'ACKNOWLEDGE_VENDOR_CHARGES'});expect(()=>next(r,vendor,{action:'BOOK_PICKUP',carrier:'X',tracking:'',reference:'X'})).toThrow('tracking');const rejected=next(row(),admin,{action:'REJECT',note:'Synthetic evidence insufficient'});expect(rejected.status).toBe('REJECTED');expect(()=>next(rejected,admin,{action:'APPROVE',note:'synthetic reviewed'})).toThrow();});
it('requires an operator, valid result and one QC decision only',()=>{let r={...row(),status:'PICKED_UP' as const};expect(()=>next(r,customer,{action:'RECORD_RETURN_QC',disposition:'RESTOCK',note:'Inspected synthetic M'})).toThrow('Vendor');expect(()=>next(r,vendor,{action:'RECORD_RETURN_QC',disposition:'unknown',note:'Inspected synthetic M'})).toThrow('Choose');const qc=next(r,vendor,{action:'RECORD_RETURN_QC',disposition:'RESTOCK',note:'Inspected synthetic M'});expect(qc.document.qualityCheck?.disposition).toBe('RESTOCK');expect(()=>next(qc,vendor,{action:'RECORD_RETURN_QC',disposition:'QUARANTINE',note:'Attempt second decision'})).toThrow('already');});
it('accepts exact HTTP authority when Next normalizes loopback URL',()=>expect(sameOriginExchangeRequest(new Request('http://localhost:4196/api/exchanges',{headers:{origin:'http://127.0.0.1:4196',host:'127.0.0.1:4196','content-type':'application/json','sec-fetch-site':'same-origin'}}))).toBe(true));
it.each([null,'null','https://127.0.0.1:4196','http://evil.invalid','http://127.0.0.1:4197','http://127.0.0.1:4196/path'])('rejects foreign/missing/malformed origin %s',origin=>{const h:Record<string,string>={host:'127.0.0.1:4196','content-type':'application/json'};if(origin!==null)h.origin=origin;expect(sameOriginExchangeRequest(new Request('http://localhost:4196/api/exchanges',{headers:h}))).toBe(false);});
