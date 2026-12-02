import {CommercialPolicyError, readCommercialSnapshot, roundMoney} from './commercial-policy';

export type FullReturnOrder = {
  id:string; vendorId:string|null; status:string; paymentMethod:string;
  paymentId:string|null; totalAmount:number; commercialSnapshot:unknown;
};
export type SavedReturnPayment = {
  orderId:string; orderAmount:bigint|number; attemptAmount:bigint|number;
  boundTotal:bigint|number; currency:string; status:string; provider:string;
  paymentId:string|null; providerOrderId:string|null;
};
const fail=(message:string):never=>{throw new CommercialPolicyError(message);};
const minor=(value:number)=>{
  const n=Math.round(value*100);
  if(typeof value!=='number'||!Number.isFinite(value)||value<0||!Number.isSafeInteger(n)||Math.abs(value*100-n)>0.00001)fail('Invalid saved refund amount');
  return n;
};
const integer=(value:bigint|number)=>{
  if(typeof value!=='number'&&typeof value!=='bigint')fail('Invalid saved payment evidence');
  const n=Number(value);if(!Number.isSafeInteger(n)||n<0)fail('Invalid saved payment evidence');return n;
};

// Full-return customer cash quote only. No provider refund or settlement write.
// The paid per-order amount comes from a committed PAID payment binding, not
// current catalog prices, a client coupon, or the total of a multi-order attempt.
export function quoteFullReturn(order:FullReturnOrder,payment:SavedReturnPayment|null,
  fault:'CUSTOMER_CHOICE'|'VENDOR_FAULT') {
  if(!['CUSTOMER_CHOICE','VENDOR_FAULT'].includes(fault))fail('Invalid return fault');
  const saved=readCommercialSnapshot(order.commercialSnapshot);
  if(!order.vendorId||saved.vendorId!==order.vendorId)fail('Saved refund Vendor binding mismatch');
  if(!['PAID','SHIPPED','DELIVERED','RETURNED'].includes(order.status))fail('Saved paid order evidence required');
  if(!payment)throw new CommercialPolicyError('Saved paid payment binding required');
  if(payment.orderId!==order.id||payment.status!=='PAID'||payment.currency!=='INR'||
    !['RAZORPAY','STRIPE'].includes(order.paymentMethod)||payment.provider!==order.paymentMethod||
    !order.paymentId||payment.paymentId!==order.paymentId||!payment.providerOrderId)fail('Saved paid payment binding required');
  const paid=integer(payment.orderAmount),attempt=integer(payment.attemptAmount);
  if(attempt<=0||integer(payment.boundTotal)!==attempt||paid>attempt||paid!==minor(order.totalAmount))fail('Saved payment totals mismatch');
  const originalDelivery=minor(saved.deliveryCharge),grossProduct=minor(saved.productSubtotal);
  const allocation=(order.commercialSnapshot as {customerPaymentAllocation?:unknown}).customerPaymentAllocation;
  let productPaid:number,delivery:number;
  if(allocation===undefined){
    // Unchanged v1 snapshots were written without a coupon. Only an exact paid
    // gross total proves their allocation; a lower total is not guessed to be
    // a product coupon rather than a delivery discount or another adjustment.
    if(paid!==minor(saved.total))fail('Saved after-coupon product/delivery allocation required');
    productPaid=grossProduct;delivery=originalDelivery;
  }else{
    if(!allocation||typeof allocation!=='object'||Array.isArray(allocation))fail('Invalid saved payment allocation');
    const a=allocation as {schemaVersion?:unknown;currency?:unknown;productPaidAfterCoupon?:unknown;deliveryPaid?:unknown};
    if(a.schemaVersion!==1||a.currency!=='INR')fail('Invalid saved payment allocation');
    productPaid=minor(a.productPaidAfterCoupon as number);delivery=minor(a.deliveryPaid as number);
    if(productPaid>grossProduct||delivery>originalDelivery||productPaid+delivery!==paid)fail('Saved paid product allocation mismatch');
  }
  const pickup=fault==='CUSTOMER_CHOICE'?Math.min(6000,productPaid):0;
  const productRefund=Math.max(0,productPaid-pickup);
  const deliveryRefund=fault==='VENDOR_FAULT'?delivery:0;
  const reverseRates=saved.lines.map(l=>l.policy.reversePickup);
  const reverseEstimate=reverseRates.every(r=>r===reverseRates[0])?reverseRates[0]:null;
  const fee=roundMoney(saved.lines.reduce((sum,l)=>sum+l.policy.commission*l.quantity,0));
  return {
    kind:'RETURN' as const,fault,fullReturn:true,refundPolicyVersion:'owner-pickup-cap-20261202-v1',
    currency:'INR',paymentSource:'SAVED_ORDER_PAYMENT_BINDING',customerPaidProductAmount:productPaid/100,
    customerPickupDeduction:pickup/100,customerProductRefund:productRefund/100,
    originalDeliveryRefund:deliveryRefund/100,originalDeliveryRetained:(delivery-deliveryRefund)/100,
    customerTotalRefund:(productRefund+deliveryRefund)/100,
    customerCourierCharge:pickup/100,
    courierCost:{reverseEstimate,actualReverseInvoice:null,status:reverseEstimate===null?'PENDING':'SAVED_POLICY_ESTIMATE_ONLY'},
    originalFreeDelivery:saved.freeDelivery,originalFreeDeliveryWaivesAfterSale:false,
    marketplaceFeeReversal:fee,vendorPackagingLoss:null,
    gstCreditNote:'FINANCE_PENDING',settlementPosting:'BLOCKED_PENDING_FINANCE_MAPPING',
  };
}
