import {quotePreviewWriteBlock} from '@/lib/quote-preview-http';
import {NextResponse} from 'next/server';
import {stripeClient} from '@/lib/payment-provider';
import {processStripeEvent} from '@/lib/payment-events';
import {PaymentError} from '@/lib/payment-state';
export const runtime='nodejs';
export async function POST(request:Request) {
 const blocked=quotePreviewWriteBlock();if(blocked)return blocked;
  const secret=process.env.STRIPE_WEBHOOK_SECRET,signature=request.headers.get('stripe-signature');
  if(!secret)return NextResponse.json({error:'Webhook not configured'},{status:503});
  if(!signature)return NextResponse.json({error:'Missing signature'},{status:400});
  let event;
  try {event=stripeClient().webhooks.constructEvent(await request.text(),signature,secret);}
  catch {return NextResponse.json({error:'Webhook signature verification failed'},{status:400});}
  try {return NextResponse.json(await processStripeEvent(event));}
  catch(error) {return NextResponse.json({error:error instanceof PaymentError?error.message:'Payment event not committed; retry required'},{status:error instanceof PaymentError?error.status:503});}
}
