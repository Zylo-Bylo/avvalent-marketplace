import {describe,it,expect} from 'vitest';
import {quoteCommercialOrder,type CommercialPolicy} from '@/lib/commercial-policy';
import {quoteFullReturn,type FullReturnOrder,type SavedReturnPayment} from '@/lib/full-return-refund';

function fixture(P:number,D:number,reverse:number|null=241.90){
 const policy:CommercialPolicy={version:'synthetic-only',effectiveAt:'2026-01-01T00:00:00Z',vendorId:'v',productId:'p',customerPrice:500,vendorBaseGstInclusive:100,packaging:6,commission:10,commissionGstPercent:null,freeDeliveryThreshold:D?1000:100,paidForwardDelivery:60,reversePickup:reverse,replacementDelivery:null};
 const snapshot=quoteCommercialOrder('v',[{productId:'p',variantId:null,quantity:1,policy}]);
 const order:FullReturnOrder={id:'o',vendorId:'v',status:'DELIVERED',paymentMethod:'RAZORPAY',paymentId:'synthetic-paid',totalAmount:P+D,commercialSnapshot:{...snapshot,customerPaymentAllocation:{schemaVersion:1,currency:'INR',productPaidAfterCoupon:P,deliveryPaid:D}}};
 const paid:SavedReturnPayment={orderId:'o',orderAmount:Math.round((P+D)*100),attemptAmount:1000000,boundTotal:1000000,currency:'INR',status:'PAID',provider:'RAZORPAY',paymentId:'synthetic-paid',providerOrderId:'synthetic-order'};
 return {order,paid};
}
describe('actual full-return calculation from saved pricing/payment',()=>{
 for(const D of [0,60])for(const [P,U,R]of [[0,0,0],[59.99,59.99,0],[60,60,0],[60.01,60,0.01]])for(const fault of ['CUSTOMER_CHOICE','VENDOR_FAULT'] as const){
  it(`${fault} P=${P} delivery=${D}`,()=>{
   const f=fixture(P,D),before=JSON.stringify(f),q=quoteFullReturn(f.order,f.paid,fault);
   expect(q).toMatchObject({customerPaidProductAmount:P,customerPickupDeduction:fault==='CUSTOMER_CHOICE'?U:0,customerProductRefund:fault==='CUSTOMER_CHOICE'?R:P,originalDeliveryRefund:fault==='VENDOR_FAULT'?D:0,originalDeliveryRetained:fault==='CUSTOMER_CHOICE'?D:0,customerTotalRefund:fault==='CUSTOMER_CHOICE'?R:Math.round((P+D)*100)/100,gstCreditNote:'FINANCE_PENDING',settlementPosting:'BLOCKED_PENDING_FINANCE_MAPPING'});
   expect(JSON.stringify(f)).toBe(before);
  });
 }
 it('courier estimates never drive the customer deduction',()=>{
  for(const reverse of [null,0,60,241.90,999]){const f=fixture(59.99,60,reverse);expect(quoteFullReturn(f.order,f.paid,'CUSTOMER_CHOICE')).toMatchObject({customerPickupDeduction:59.99,customerProductRefund:0,courierCost:{reverseEstimate:reverse,actualReverseInvoice:null}});}
 });
 it('uses the per-order binding, not the entire multi-order payment',()=>{const f=fixture(60.01,0);expect(quoteFullReturn(f.order,f.paid,'CUSTOMER_CHOICE').customerPaidProductAmount).toBe(60.01);});
 it('keeps zero paid product amount; no gross-price fallback',()=>{const f=fixture(0,0);expect(quoteFullReturn(f.order,f.paid,'CUSTOMER_CHOICE').customerTotalRefund).toBe(0);});
 it('requires explicit after-coupon allocation for discounted totals',()=>{const f=fixture(59.99,60);delete (f.order.commercialSnapshot as any).customerPaymentAllocation;expect(()=>quoteFullReturn(f.order,f.paid,'CUSTOMER_CHOICE')).toThrow('allocation required');});
 it('allows the original no-discount snapshot only with exactly matching paid gross total',()=>{const f=fixture(500,60);delete (f.order.commercialSnapshot as any).customerPaymentAllocation;expect(quoteFullReturn(f.order,f.paid,'CUSTOMER_CHOICE')).toMatchObject({customerPaidProductAmount:500,customerTotalRefund:440});});
 it('rejects missing paid binding',()=>{const f=fixture(59.99,60);expect(()=>quoteFullReturn(f.order,null,'CUSTOMER_CHOICE')).toThrow('binding');});
 it.each(['currency','paymentId','provider','orderId','status'] as const)('rejects mismatched saved proof: %s',key=>{const f=fixture(60,60);expect(()=>quoteFullReturn(f.order,{...f.paid,[key]:'MISMATCH'},'CUSTOMER_CHOICE')).toThrow();});
 it('rejects total mismatch, underfunded delivery and overpaid product',()=>{
  const f=fixture(60,60);expect(()=>quoteFullReturn({...f.order,totalAmount:119.99},f.paid,'CUSTOMER_CHOICE')).toThrow('totals');
  const low=fixture(0,60);expect(()=>quoteFullReturn({...low.order,totalAmount:59},{...low.paid,orderAmount:5900},'CUSTOMER_CHOICE')).toThrow('allocation');
  const high=fixture(501,0);expect(()=>quoteFullReturn(high.order,high.paid,'CUSTOMER_CHOICE')).toThrow('allocation');
 });
 it('rejects unpaid/COD without verified gateway proof rather than assuming collection',()=>{const f=fixture(60,60);expect(()=>quoteFullReturn({...f.order,status:'PENDING'},f.paid,'CUSTOMER_CHOICE')).toThrow('paid');expect(()=>quoteFullReturn({...f.order,paymentMethod:'COD'},f.paid,'CUSTOMER_CHOICE')).toThrow('binding');});
});
