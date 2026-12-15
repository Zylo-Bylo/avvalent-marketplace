import {observePayment,type PaymentObservation} from './payment-state';
import {notifyOrderPlaced} from './order-notifications';

export async function recordVerifiedPayment(observation:PaymentObservation) {
  const result=await observePayment(observation);
  // Only the committed winner may notify. A notification failure cannot turn a
  // committed payment into a provider retry or another inventory conversion.
  if(result.outcome==='PAID'&&!result.replayed) {
    void notifyOrderPlaced(result.orderIds,'Verified payment').catch(()=>console.warn('Payment notification unavailable; payment remains committed.'));
  }
  return result;
}
