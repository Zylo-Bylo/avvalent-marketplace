import {quotePreviewWriteBlock} from '@/lib/quote-preview-http';
import {NextResponse} from 'next/server';
import {verifyPaymentHmac} from '@/lib/payment-provider';
import {processRazorpayEvent} from '@/lib/payment-events';
import {PaymentError} from '@/lib/payment-state';
export const runtime='nodejs';
export async function POST(request:Request) {
 const blocked=quotePreviewWriteBlock();if(blocked)return blocked;
  const secret=process.env.RAZORPAY_WEBHOOK_SECRET;
  if(!secret)return NextResponse.json({error:'Webhook not configured'},{status:503});
  const payload=await request.text();
  if(!verifyPaymentHmac(payload,request.headers.get('x-razorpay-signature'),secret))return NextResponse.json({error:'Invalid webhook signature'},{status:400});
  const eventId=request.headers.get('x-razorpay-event-id');
  if(!eventId)return NextResponse.json({error:'Missing provider event ID'},{status:400});
  let body;try {body=JSON.parse(payload);}catch {return NextResponse.json({error:'Invalid event envelope'},{status:400});}
  try {return NextResponse.json(await processRazorpayEvent(body,eventId));}
  catch(error) {return NextResponse.json({error:error instanceof PaymentError?error.message:'Payment event not committed; retry required'},{status:error instanceof PaymentError?error.status:503});}
}
