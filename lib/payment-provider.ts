import Stripe from 'stripe';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {PaymentError} from './payment-state';

export function verifyPaymentHmac(payload:string,signature:string|null,secret:string) {
  if(!signature||!/^[a-f0-9]{64}$/i.test(signature)||!secret)return false;
  return timingSafeEqual(createHmac('sha256',secret).update(payload).digest(),Buffer.from(signature,'hex'));
}
export function stripeClient() {
  const key=process.env.STRIPE_SECRET_KEY;
  if(!key)throw new PaymentError('Stripe not configured',503);
  return new Stripe(key,{apiVersion:'2022-11-15',timeout:10000,maxNetworkRetries:0});
}
export async function razorpayRequest(path:string,body?:unknown) {
  const key=process.env.RAZORPAY_KEY_ID,secret=process.env.RAZORPAY_KEY_SECRET;
  if(!key||!secret)throw new PaymentError('Razorpay not configured',503);
  if(!/^orders$|^payments\/pay_[A-Za-z0-9]+$/.test(path))throw new PaymentError('Invalid provider resource',400);
  const response=await fetch(`https://api.razorpay.com/v1/${path}`,{method:body?'POST':'GET',headers:{Authorization:`Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000),redirect:'error',cache:'no-store'});
  if(!response.ok)throw new PaymentError('Provider request failed; outcome requires reconciliation',502);
  return response.json();
}
