import {quotePreviewWriteBlock} from '@/lib/quote-preview-http';
import {recordVerifiedPayment} from '@/lib/payment-notifications';
import {NextResponse} from 'next/server';
import {getAuthSession} from '@/lib/session-cookies';
import {PaymentError} from '@/lib/payment-state';
import {razorpayRequest,stripeClient,verifyPaymentHmac} from '@/lib/payment-provider';
export async function POST(request:Request) {
 const blocked=quotePreviewWriteBlock();if(blocked)return blocked;
  try {
    const user=await getAuthSession();if(!user?.userId)return NextResponse.json({error:'Unauthorized'},{status:401});
    const body=await request.json(),orderIds=body.orderIds??[body.orderId];
    if(!Array.isArray(orderIds)||!orderIds.length||orderIds.length>50||orderIds.some((id:unknown)=>typeof id!=='string')||!orderIds.includes(body.orderId))throw new PaymentError('Invalid order selection',400);
    let result;
    if(body.paymentMethod==='RAZORPAY') {
      if(typeof body.razorpayOrderId!=='string'||typeof body.razorpayPaymentId!=='string'||!verifyPaymentHmac(body.razorpayOrderId+'|'+body.razorpayPaymentId,body.razorpaySignature,process.env.RAZORPAY_KEY_SECRET||''))throw new PaymentError('Invalid payment signature',400);
      const payment=await razorpayRequest('payments/'+body.razorpayPaymentId);
      if(payment.id!==body.razorpayPaymentId||payment.order_id!==body.razorpayOrderId||payment.status!=='captured'||payment.captured!==true)throw new PaymentError('Captured payment identity mismatch');
      result=await recordVerifiedPayment({provider:'RAZORPAY',providerOrderId:payment.order_id,paymentId:payment.id,eventId:'callback:'+payment.id,amount:payment.amount,currency:payment.currency,state:'PAID',orderIds,userId:user.userId});
    } else if(body.paymentMethod==='STRIPE') {
      if(typeof body.sessionId!=='string'||!/^cs_[A-Za-z0-9_]+$/.test(body.sessionId))throw new PaymentError('Invalid checkout session',400);
      const session=await stripeClient().checkout.sessions.retrieve(body.sessionId,{expand:['payment_intent']});
      const intent=session.payment_intent;
      if(session.id!==body.sessionId||session.payment_status!=='paid'||!intent||typeof intent==='string'||intent.status!=='succeeded'||intent.currency!==session.currency||intent.amount_received!==session.amount_total)throw new PaymentError('Stripe captured payment mismatch');
      result=await recordVerifiedPayment({provider:'STRIPE',providerOrderId:session.id,paymentId:intent.id,eventId:'callback:'+session.id,amount:session.amount_total!,currency:session.currency!,state:'PAID',orderIds,userId:user.userId});
    } else throw new PaymentError('Unsupported payment method',400);
    return NextResponse.json({...result,message:result.outcome==='RECONCILIATION'?'Payment requires reconciliation; no automatic fulfilment.':'Payment confirmation recorded.'},{status:result.outcome==='RECONCILIATION'?409:200});
  } catch(error) {return NextResponse.json({error:error instanceof PaymentError?error.message:'Payment confirmation unavailable; retry the same payment after checking its outcome.'},{status:error instanceof PaymentError?error.status:503});}
}
