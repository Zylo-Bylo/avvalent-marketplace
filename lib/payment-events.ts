import {recordVerifiedPayment} from '@/lib/payment-notifications';
import {prisma} from './prisma';
import {PaymentError,type PaymentObservation} from './payment-state';
import {stripeClient} from './payment-provider';

// Accept only an already signature-verified provider envelope.
export async function processStripeEvent(event:{id:string;type:string;data:{object:unknown}}) {
  const obj=event.data.object as Record<string,any>;
  const states:Record<string,PaymentObservation['state']>={
    'checkout.session.completed':'PAID','checkout.session.async_payment_succeeded':'PAID',
    'checkout.session.async_payment_failed':'FAILED','checkout.session.expired':'EXPIRED',
    'payment_intent.payment_failed':'FAILED','payment_intent.canceled':'CANCELLED',
  };
  const state=states[event.type];if(!state)return {outcome:'IGNORED'};
  if(event.type==='checkout.session.completed'&&obj.payment_status!=='paid')return {outcome:'AWAITING_PAYMENT'};
  const intentEvent=event.type.startsWith('payment_intent.');
  let sessionId=obj.id;
  if(intentEvent) {
    const id=obj.metadata?.paymentAttemptId;
    if(typeof id!=='string')throw new PaymentError('Payment attempt metadata missing');
    const rows=await prisma.$queryRaw<{providerOrderId:string}[]>`SELECT "providerOrderId" FROM "PaymentAttempt" WHERE "id"=${id} AND "provider"='STRIPE'`;
    sessionId=rows[0]?.providerOrderId;
    if(!sessionId)throw new PaymentError('Saved checkout session unavailable');
    // Metadata alone must not let a different intent cancel this order.
    const session=await stripeClient().checkout.sessions.retrieve(sessionId);
    const boundIntent=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id;
    if(session.id!==sessionId||boundIntent!==obj.id||session.amount_total!==obj.amount||session.currency!==obj.currency)throw new PaymentError('Payment intent does not match saved checkout');
  }
  const paymentId=intentEvent?obj.id:typeof obj.payment_intent==='string'?obj.payment_intent:obj.payment_intent?.id;
  if(state==='PAID'&&obj.payment_status!=='paid')throw new PaymentError('Provider payment not paid');
  return recordVerifiedPayment({provider:'STRIPE',providerOrderId:sessionId,paymentId,eventId:event.id,amount:intentEvent?obj.amount:obj.amount_total,currency:obj.currency,state});
}

export async function processRazorpayEvent(body:Record<string,any>,eventId:string) {
  if(!['payment.captured','order.paid','payment.failed'].includes(body.event))return {outcome:'IGNORED'};
  const payment=body.payload?.payment?.entity;
  if(!payment||!payment.id||!payment.order_id)throw new PaymentError('Provider payment binding missing',400);
  const success=body.event!=='payment.failed';
  if(success&&(payment.status!=='captured'||payment.captured!==true))throw new PaymentError('Provider payment not captured');
  if(!success&&payment.status!=='failed')throw new PaymentError('Provider failure state mismatch');
  return recordVerifiedPayment({provider:'RAZORPAY',providerOrderId:payment.order_id,paymentId:payment.id,eventId,amount:payment.amount,currency:payment.currency,state:success?'PAID':'FAILED'});
}
