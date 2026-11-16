import {describe,it,expect} from 'vitest';
import {calculateMarketplacePricing} from '@/lib/pricing';
import {commercialUnitAmounts,quoteCommercialOrder,quoteAfterSale,readCommercialSnapshot,validateCommercialPolicy,policyForProduct,type CommercialPolicy} from '@/lib/commercial-policy';
import {commercialCheckoutQuotes} from '@/lib/checkout-commercial';
// Synthetic dated policy only. No real SKU/identity or Finance approval inferred.
const p:CommercialPolicy={version:'synthetic-v1',effectiveAt:'2026-01-01T00:00:00+05:30',vendorId:'test-vendor',productId:'test-toothpaste',customerPrice:370,vendorBaseGstInclusive:160,packaging:8,commission:16,commissionGstPercent:null,freeDeliveryThreshold:1000,paidForwardDelivery:60,reversePickup:60,replacementDelivery:60};
const order=(quantity=7,policy=p)=>quoteCommercialOrder(policy.vendorId,[{productId:policy.productId,variantId:null,quantity,policy}]);
describe('explicit commercial terms',()=>{
 it('keeps 370 inclusive packing; pays 168 without subtracting commission again',()=>{
  const a=commercialUnitAmounts(p);expect(a).toMatchObject({customerPrice:370,vendorBase:160,packaging:8,vendorPayout:168,remainingAllocation:202,commission:16,commissionGst:null,otherExpensesAndResidual:null,accountingStatus:'FINANCE_PENDING'});
  const price=calculateMarketplacePricing({commercialPolicy:p,mrp:400});expect(price).toMatchObject({finalCustomerPrice:370,vendorPrice:160,packagingCharge:8,vendorPayout:168,platformCommissionAmount:16,shippingCharge:0});
 });
 it('does not change legacy pricing defaults',()=>expect(calculateMarketplacePricing({vendorPrice:160,packagingCharge:8,shippingCharge:0})).toMatchObject({finalCustomerPrice:184,vendorPayout:160}));
 it.each([[6,960,false,60,2280],[7,1120,true,0,2590],[8,1280,true,0,2960]])('%i units uses vendor base alone', (q,base,free,delivery,total)=>expect(order(Number(q))).toMatchObject({vendorBaseSubtotal:base,freeDelivery:free,deliveryCharge:delivery,total}));
 it('supports exactly 1000 at threshold and excludes packing/customer markup',()=>{expect(order(1,{...p,vendorBaseGstInclusive:1000,customerPrice:1300,commission:100})).toMatchObject({freeDelivery:true});expect(order(6).vendorBaseSubtotal).toBe(960);});
 it('never invents a below-threshold paid delivery charge',()=>expect(()=>order(1,{...p,paidForwardDelivery:null})).toThrow('pending'));
 it('allows 7 units without needing a missing paid-delivery rate',()=>expect(order(7,{...p,paidForwardDelivery:null}).total).toBe(2590));
 it.each([0,-1,1.5,NaN])('rejects invalid quantity %s',q=>expect(()=>order(q)).toThrow());
 it.each(['','tomorrow','2099-01-01T00:00:00Z','2026-01-01'])('rejects unset/future/unzoned activation %s',effectiveAt=>expect(()=>order(7,{...p,effectiveAt})).toThrow());
 it('rejects wrong product/vendor binding',()=>expect(()=>validateCommercialPolicy(p,'other','test-toothpaste')).toThrow('binding'));
 it('never activates by product name or inherited prototype',()=>{expect(policyForProduct({name:'Toothpaste'},'test-vendor','test-toothpaste')).toBeNull();expect(policyForProduct({commercialPolicies:Object.create({'test-toothpaste':p})},'test-vendor','test-toothpaste')).toBeNull();});
 it('uses an immutable copy and verifies saved totals',()=>{const saved=order();p.customerPrice=371;expect(readCommercialSnapshot(saved).total).toBe(2590);p.customerPrice=370;expect(()=>readCommercialSnapshot({...saved,total:1})).toThrow('totals');});
 it.each(['CUSTOMER_CHOICE','VENDOR_FAULT'] as const)('exchange attributes both legs, %s',fault=>{
  const q=quoteAfterSale(order(),{kind:'EXCHANGE',fault,quantities:[1]});expect(q).toMatchObject({reversePickup:60,replacementDelivery:60,customerCourierCharge:fault==='CUSTOMER_CHOICE'?120:0,vendorCourierCharge:fault==='VENDOR_FAULT'?120:0,originalFreeDelivery:true,originalFreeDeliveryWaivesAfterSale:false,customerProductRefund:0,marketplaceFeeReversal:0});
 });
 it('charges two legs per shipment, not per returned bottle',()=>expect(quoteAfterSale(order(),{kind:'EXCHANGE',fault:'CUSTOMER_CHOICE',quantities:[7]}).customerCourierCharge).toBe(120));
 it('partial return reverses only returned units fee, retains paid forward customer-choice',()=>expect(quoteAfterSale(order(6),{kind:'RETURN',fault:'CUSTOMER_CHOICE',quantities:[2]})).toMatchObject({marketplaceFeeReversal:32,customerProductRefund:740,originalDeliveryRefund:0,vendorPackagingLoss:16,gstCreditNote:'FINANCE_PENDING',settlementPosting:'BLOCKED_PENDING_FINANCE_MAPPING'}));
 it('full fault return refunds full collected delivery; partial allocation remains pending',()=>{expect(quoteAfterSale(order(6),{kind:'RETURN',fault:'VENDOR_FAULT',quantities:[6]})).toMatchObject({originalDeliveryRefund:60,marketplaceFeeReversal:96});expect(quoteAfterSale(order(6),{kind:'RETURN',fault:'VENDOR_FAULT',quantities:[1]})).toMatchObject({originalDeliveryRefund:null,partialDeliveryAllocation:'ALLOCATION_METHOD_PENDING'});});
 it.each([[],[0],[8],[-1],[0.5]].map(quantities=>({quantities})))('rejects invalid after-sale selection $quantities',({quantities})=>expect(()=>quoteAfterSale(order(),{kind:'EXCHANGE',fault:'CUSTOMER_CHOICE',quantities})).toThrow());
 it('rejects unknown fault and missing courier rate',()=>{expect(()=>quoteAfterSale(order(),{kind:'EXCHANGE',fault:'unknown' as never,quantities:[1]})).toThrow();expect(()=>quoteAfterSale(order(7,{...p,replacementDelivery:null}),{kind:'EXCHANGE',fault:'CUSTOMER_CHOICE',quantities:[1]})).toThrow('pending');});
 it('computes tax only from explicitly supplied Finance rate; residual is not profit',()=>expect(commercialUnitAmounts({...p,commissionGstPercent:18})).toMatchObject({commissionGst:2.88,otherExpensesAndResidual:183.12,accountingStatus:'EXPENSE_ALLOCATION_PENDING'}));
 it('rejects insufficient allocation and malformed amounts',()=>{expect(()=>order(7,{...p,customerPrice:170})).toThrow();expect(()=>order(7,{...p,packaging:NaN})).toThrow();expect(()=>order(7,{...p,commissionGstPercent:10000})).toThrow();});
});
describe('checkout trusted binding',()=>{
 const product={id:p.productId,vendorId:p.vendorId,price:370,vendor:{metadata:{commercialPolicies:{[p.productId]:p}}}};
 const item={id:p.productId,quantity:7};
 it('quotes trusted metadata and rejects cross-product variant',()=>{expect(commercialCheckoutQuotes([item],[product],[]).get(p.vendorId)?.total).toBe(2590);expect(()=>commercialCheckoutQuotes([{...item,variantId:'wrong'}],[product],[{id:'wrong',productId:'other',price:370}])).toThrow('Variant');});
 it('rejects stored price mismatch and mixed eligibility',()=>{expect(()=>commercialCheckoutQuotes([item],[{...product,price:369}],[])).toThrow('price');const other={...product,id:'other',vendor:{metadata:{}}};expect(()=>commercialCheckoutQuotes([item,{id:'other',quantity:1}],[product,other],[])).toThrow('Mixed');});
 it('does not pool thresholds across vendors',()=>{const second={...p,vendorId:'other-vendor',productId:'other-product'};const q=commercialCheckoutQuotes([{...item,quantity:4},{id:second.productId,quantity:4}],[product,{...product,id:second.productId,vendorId:second.vendorId,vendor:{metadata:{commercialPolicies:{[second.productId]:second}}}}],[]);expect([...q.values()].map(v=>v?.freeDelivery)).toEqual([false,false]);});
});
