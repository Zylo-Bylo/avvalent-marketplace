// Explicit per-product commercial terms. Never infer a policy from a name/SKU,
// and never turn a review template into marketplace-wide defaults.
export type CommercialPolicy = {
  version: string; effectiveAt: string; vendorId: string; productId: string;
  customerPrice: number; vendorBaseGstInclusive: number; packaging: number;
  commission: number; commissionGstPercent: number | null;
  freeDeliveryThreshold: number; paidForwardDelivery: number | null;
  reversePickup: number | null; replacementDelivery: number | null;
};
export class CommercialPolicyError extends Error {}
const fail = (message: string): never => { throw new CommercialPolicyError(message); };
const amount = (value: unknown, name: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 ||
      Math.abs(value * 100 - Math.round(value * 100)) > 0.000001) fail(`Invalid ${name}`);
  return value as number;
};
export const roundMoney = (value: number) => Math.round(value * 100) / 100;
export function validateCommercialPolicy(value: unknown, vendorId: string, productId: string, now = Date.now()): CommercialPolicy {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('Commercial policy missing');
  const p = value as CommercialPolicy;
  const keys=['version','effectiveAt','vendorId','productId','customerPrice','vendorBaseGstInclusive','packaging','commission','commissionGstPercent','freeDeliveryThreshold','paidForwardDelivery','reversePickup','replacementDelivery'];
  if(Object.keys(p).some(k=>!keys.includes(k))||keys.some(k=>!Object.hasOwn(p,k)))fail('Unexpected or missing commercial policy fields');
  if (!p.version || typeof p.version !== 'string' || p.vendorId !== vendorId || p.productId !== productId) fail('Commercial policy binding mismatch');
  if (typeof p.effectiveAt !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(p.effectiveAt) ||
      !Number.isFinite(Date.parse(p.effectiveAt)) || Date.parse(p.effectiveAt) > now) fail('Commercial policy effective timestamp pending');
  for (const k of ['customerPrice','vendorBaseGstInclusive','packaging','commission','freeDeliveryThreshold'] as const) amount(p[k], k);
  for (const k of ['paidForwardDelivery','reversePickup','replacementDelivery','commissionGstPercent'] as const) {
    if (p[k] !== null) amount(p[k], k);
  }
  if(p.commissionGstPercent!==null&&p.commissionGstPercent>100)fail('Invalid commission GST percentage');
  if (p.customerPrice < roundMoney(p.vendorBaseGstInclusive + p.packaging + p.commission)) fail('Commercial allocation exceeds customer price');
  if (p.commissionGstPercent !== null && p.commission + p.commission * p.commissionGstPercent / 100 > p.customerPrice - p.vendorBaseGstInclusive - p.packaging) fail('Commission GST exceeds remaining allocation');
  return structuredClone(p);
}
export function policyForProduct(metadata: unknown, vendorId: string, productId: string): CommercialPolicy | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const policies = (metadata as Record<string, unknown>).commercialPolicies;
  if (!policies || typeof policies !== 'object' || Array.isArray(policies) || !Object.hasOwn(policies, productId)) return null;
  return validateCommercialPolicy((policies as Record<string, unknown>)[productId], vendorId, productId);
}
export function commercialUnitAmounts(p: CommercialPolicy) {
  const vendorProductAndPacking = roundMoney(p.vendorBaseGstInclusive + p.packaging);
  const remainingAllocation = roundMoney(p.customerPrice - vendorProductAndPacking);
  const commissionGst = p.commissionGstPercent === null ? null : roundMoney(p.commission * p.commissionGstPercent / 100);
  return {customerPrice:p.customerPrice, vendorBase:p.vendorBaseGstInclusive, packaging:p.packaging,
    vendorProductAndPacking, vendorPayout:vendorProductAndPacking, remainingAllocation,
    commission:p.commission, commissionGst,
    otherExpensesAndResidual:commissionGst === null ? null : roundMoney(remainingAllocation-p.commission-commissionGst),
    accountingStatus:commissionGst === null ? 'FINANCE_PENDING' : 'EXPENSE_ALLOCATION_PENDING'};
}
export type CommercialLine = {productId:string; variantId:string|null; quantity:number; policy:CommercialPolicy};
export type CommercialSnapshot = {schemaVersion:1; vendorId:string; createdAt:string; lines:CommercialLine[];
  vendorBaseSubtotal:number; productSubtotal:number; vendorProductAndPacking:number; deliveryCharge:number;
  freeDelivery:boolean; total:number};
export function quoteCommercialOrder(vendorId:string, lines:CommercialLine[], now=Date.now()):CommercialSnapshot {
  if(!lines.length) fail('No commercial lines');
  const admitted=lines.map(line=>{
    if(!Number.isSafeInteger(line.quantity)||line.quantity<1)fail('Invalid quantity');
    return {...line,policy:validateCommercialPolicy(line.policy,vendorId,line.productId,now)};
  });
  const first=admitted[0].policy;
  if(admitted.some(l=>l.policy.freeDeliveryThreshold!==first.freeDeliveryThreshold||l.policy.paidForwardDelivery!==first.paidForwardDelivery))fail('Conflicting vendor delivery policies');
  const sum=(f:(p:CommercialPolicy)=>number)=>roundMoney(admitted.reduce((s,l)=>s+f(l.policy)*l.quantity,0));
  const vendorBaseSubtotal=sum(p=>p.vendorBaseGstInclusive);
  const freeDelivery=vendorBaseSubtotal>=first.freeDeliveryThreshold;
  if(!freeDelivery&&first.paidForwardDelivery===null)fail('Paid forward-delivery charge pending');
  const deliveryCharge=freeDelivery?0:first.paidForwardDelivery!;
  const productSubtotal=sum(p=>p.customerPrice);
  return {schemaVersion:1,vendorId,createdAt:new Date(now).toISOString(),lines:admitted,vendorBaseSubtotal,productSubtotal,
    vendorProductAndPacking:sum(p=>commercialUnitAmounts(p).vendorPayout),deliveryCharge,freeDelivery,total:roundMoney(productSubtotal+deliveryCharge)};
}
// Revalidate a saved snapshot at its original time, never against a new policy.
export function readCommercialSnapshot(value:unknown):CommercialSnapshot {
  if(!value||typeof value!=='object')fail('Commercial snapshot missing');
  const saved=value as CommercialSnapshot;
  if(saved.schemaVersion!==1||!Array.isArray(saved.lines)||!Number.isFinite(Date.parse(saved.createdAt)))fail('Invalid commercial snapshot');
  const expected=quoteCommercialOrder(saved.vendorId,saved.lines,Date.parse(saved.createdAt));
  for(const k of ['vendorBaseSubtotal','productSubtotal','vendorProductAndPacking','deliveryCharge','freeDelivery','total'] as const)if(saved[k]!==expected[k])fail('Commercial snapshot totals mismatch');
  return expected;
}
export function quoteAfterSale(snapshot:CommercialSnapshot,input:{kind:'RETURN'|'EXCHANGE';fault:'CUSTOMER_CHOICE'|'VENDOR_FAULT';quantities:number[]}) {
  const saved=readCommercialSnapshot(snapshot);
  if(!['RETURN','EXCHANGE'].includes(input.kind)||!['CUSTOMER_CHOICE','VENDOR_FAULT'].includes(input.fault)||!Array.isArray(input.quantities)||input.quantities.length!==saved.lines.length)fail('Invalid after-sale request');
  let reverse=0,replacement=0,productRefund=0,commissionReversal=0,packingLoss=0;
  const selected=saved.lines.map((line,i)=>{
    const q=input.quantities[i];if(!Number.isSafeInteger(q)||q<0||q>line.quantity)fail('Invalid returned quantity');
    if(q){const p=line.policy;if(p.reversePickup===null||input.kind==='EXCHANGE'&&p.replacementDelivery===null)fail('After-sale courier charge pending');
      // Courier charges are per shipment, not multiplied by bottle count.
      reverse=Math.max(reverse,p.reversePickup!);replacement=Math.max(replacement,input.kind==='EXCHANGE'?p.replacementDelivery!:0);
      productRefund+=p.customerPrice*q;commissionReversal+=p.commission*q;packingLoss+=p.packaging*q;}
    return q;
  });
  if(!selected.some(Boolean))fail('No units selected');
  const selectedPolicies=saved.lines.filter((_,i)=>selected[i]>0).map(l=>l.policy);
  if(selectedPolicies.some(p=>p.reversePickup!==selectedPolicies[0].reversePickup||input.kind==='EXCHANGE'&&p.replacementDelivery!==selectedPolicies[0].replacementDelivery))fail('Conflicting after-sale shipment charges');
  const fullReturn=selected.every((q,i)=>q===saved.lines[i].quantity);
  const partialAllocationPending=input.kind==='RETURN'&&input.fault==='VENDOR_FAULT'&&!fullReturn&&saved.deliveryCharge>0;
  const deliveryRefund=partialAllocationPending?null:input.kind==='RETURN'&&input.fault==='VENDOR_FAULT'&&fullReturn?saved.deliveryCharge:0;
  const courierTotal=roundMoney(reverse+replacement);
  return {kind:input.kind,fault:input.fault,reversePickup:reverse,replacementDelivery:replacement,
    customerCourierCharge:input.fault==='CUSTOMER_CHOICE'?courierTotal:0,vendorCourierCharge:input.fault==='VENDOR_FAULT'?courierTotal:0,
    originalFreeDelivery:saved.freeDelivery,originalFreeDeliveryWaivesAfterSale:false,
    customerProductRefund:input.kind==='RETURN'?roundMoney(productRefund):0,
    originalDeliveryRefund:deliveryRefund,
    marketplaceFeeReversal:input.kind==='RETURN'?roundMoney(commissionReversal):0,
    vendorPackagingLoss:roundMoney(packingLoss),
    partialDeliveryAllocation:partialAllocationPending?'ALLOCATION_METHOD_PENDING':null,
    gstCreditNote:'FINANCE_PENDING',settlementPosting:'BLOCKED_PENDING_FINANCE_MAPPING'};
}
