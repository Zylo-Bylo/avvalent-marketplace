import {createHash, randomUUID} from 'node:crypto';
import {prisma} from './prisma';
import {changePaymentStock,lockPaymentOrders} from './payment-stock';

export class PaymentError extends Error {constructor(message:string,public status=409){super(message);}}
export type Provider='STRIPE'|'RAZORPAY';
export type PaymentObservation={provider:Provider;providerOrderId:string;paymentId?:string;eventId:string;amount:number;currency:string;state:'PAID'|'FAILED'|'CANCELLED'|'EXPIRED';orderIds?:string[];userId?:string};
type Attempt={id:string;provider:Provider;providerOrderId:string|null;paymentId:string|null;amount:bigint;currency:string;status:string};
const sameIds=(a:string[],b:string[])=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
export const minorUnits=(value:number)=>{
  const n=Math.round(value*100);
  if(!Number.isFinite(value)||value<0||!Number.isSafeInteger(n)||Math.abs(value*100-n)>0.00001)throw new PaymentError('Invalid saved payment amount');
  return n;
};
const validId=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=200&&!/[\u0000-\u001f]/.test(s);

export async function preparePaymentAttempt(provider:Provider,orderIds:string[],userId:string) {
  if(!orderIds.length||new Set(orderIds).size!==orderIds.length)throw new PaymentError('Invalid order selection',400);
  return prisma.$transaction(async tx=>{
    await lockPaymentOrders(tx,orderIds);
    const orders=await tx.order.findMany({where:{id:{in:orderIds}}});
    if(orders.length!==orderIds.length||orders.some(o=>o.userId!==userId||o.paymentMethod!==provider||o.status!=='PENDING'))throw new PaymentError('Saved order binding rejected');
    const amount=orders.reduce((s,o)=>s+minorUnits(o.totalAmount),0);
    if(!Number.isSafeInteger(amount)||amount<1)throw new PaymentError('Invalid saved payment amount');
    const id=randomUUID();
    await tx.$executeRaw`INSERT INTO "PaymentAttempt" ("id","provider","amount","currency") VALUES (${id},${provider},${amount},'INR')`;
    for(const order of orders)await tx.$executeRaw`INSERT INTO "PaymentOrderBinding" ("orderId","attemptId","amount") VALUES (${order.id},${id},${minorUnits(order.totalAmount)})`;
    return {id,amount,currency:'INR'};
  });
}

export async function bindProviderOrder(id:string,providerOrderId:string,amount:number,currency:string) {
  if(!validId(providerOrderId))throw new PaymentError('Invalid provider order ID');
  return prisma.$transaction(async tx=>{
    const identity=await tx.$queryRaw<{provider:Provider}[]>`SELECT "provider" FROM "PaymentAttempt" WHERE "id"=${id}`;
    if(!identity[0])throw new PaymentError('Saved payment attempt missing');
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${identity[0].provider+'|'+providerOrderId},0))::text`;
    const rows=await tx.$queryRaw<Attempt[]>`SELECT * FROM "PaymentAttempt" WHERE "id"=${id} FOR UPDATE`;
    const a=rows[0];
    if(!a||a.status!=='PENDING'||a.providerOrderId||Number(a.amount)!==amount||a.currency!==currency.toUpperCase())throw new PaymentError('Provider creation binding mismatch');
    const early=await tx.$queryRaw<{eventId:string}[]>`SELECT "eventId" FROM "PaymentUnmatchedEvent" WHERE "provider"=${a.provider} AND "providerOrderId"=${providerOrderId}`;
    if(early.length)throw new PaymentError('Early provider event quarantined; manual reconciliation required');
    await tx.$executeRaw`UPDATE "PaymentAttempt" SET "providerOrderId"=${providerOrderId},"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${id}`;
  });
}

export async function observePayment(o:PaymentObservation) {
  if(!validId(o.providerOrderId)||!validId(o.eventId)||(o.paymentId!==undefined&&!validId(o.paymentId))||!Number.isSafeInteger(o.amount)||o.amount<0||typeof o.currency!=='string'||!['PAID','FAILED','CANCELLED','EXPIRED'].includes(o.state)||(o.state==='PAID'&&!o.paymentId))throw new PaymentError('Malformed payment evidence',400);
  const fingerprint=createHash('sha256').update(JSON.stringify([o.provider,o.providerOrderId,o.paymentId??null,o.amount,o.currency.toUpperCase(),o.state])).digest('hex');
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${o.provider+'|'+o.providerOrderId},0))::text`;
    const rows=await tx.$queryRaw<Attempt[]>`SELECT * FROM "PaymentAttempt" WHERE "provider"=${o.provider} AND "providerOrderId"=${o.providerOrderId} FOR UPDATE`;
    const a=rows[0];
    if(!a) {
      await tx.$executeRaw`INSERT INTO "PaymentUnmatchedEvent" ("provider","eventId","providerOrderId","fingerprint") VALUES (${o.provider},${o.eventId},${o.providerOrderId},${fingerprint}) ON CONFLICT ("provider","eventId") DO NOTHING`;
      const saved=await tx.$queryRaw<{fingerprint:string}[]>`SELECT "fingerprint" FROM "PaymentUnmatchedEvent" WHERE "provider"=${o.provider} AND "eventId"=${o.eventId}`;
      if(saved[0]?.fingerprint!==fingerprint)throw new PaymentError('Conflicting unbound replay');
      return {outcome:'RECONCILIATION',replayed:false,orderIds:[]};
    }
    const binding=await tx.$queryRaw<{orderId:string;amount:bigint}[]>`SELECT "orderId","amount" FROM "PaymentOrderBinding" WHERE "attemptId"=${a.id} ORDER BY "orderId"`;
    const ids=binding.map(b=>b.orderId);await lockPaymentOrders(tx,ids);
    const orders=await tx.order.findMany({where:{id:{in:ids}}});
    if(!ids.length||orders.length!==ids.length||Number(a.amount)!==o.amount||a.currency!==o.currency.toUpperCase()||orders.some(order=>order.paymentMethod!==o.provider||minorUnits(order.totalAmount)!==Number(binding.find(b=>b.orderId===order.id)!.amount))||binding.reduce((s,b)=>s+Number(b.amount),0)!==o.amount)throw new PaymentError('Payment amount, currency or saved order mismatch');
    if(o.orderIds&&(!sameIds(ids,o.orderIds)||new Set(o.orderIds).size!==o.orderIds.length))throw new PaymentError('Payment belongs to another order');
    if(o.userId&&orders.some(order=>order.userId!==o.userId))throw new PaymentError('Payment owner mismatch',403);
    const previous=await tx.$queryRaw<{fingerprint:string;outcome:string;attemptId:string}[]>`SELECT "fingerprint","outcome","attemptId" FROM "PaymentEvent" WHERE "provider"=${o.provider} AND "eventId"=${o.eventId}`;
    if(previous[0]){
      if(previous[0].attemptId!==a.id||previous[0].fingerprint!==fingerprint)throw new PaymentError('Conflicting replay requires reconciliation');
      return {outcome:previous[0].outcome,replayed:true,orderIds:ids};
    }
    let outcome:string;
    if(a.status==='PAID') {
      outcome=o.state==='PAID'&&a.paymentId===o.paymentId?'ALREADY_PAID':'RECONCILIATION';
    } else if(o.state==='PAID') {
      if(a.status!=='PENDING'||orders.some(order=>order.status!=='PENDING'||(order.paymentId&&order.paymentId!==o.paymentId)))outcome='RECONCILIATION';
      else if(!await changePaymentStock(tx,ids,'SOLD'))outcome='RECONCILIATION';
      else {
        await tx.order.updateMany({where:{id:{in:ids},status:'PENDING'},data:{status:'PAID',paymentId:o.paymentId,statusNote:'Payment verified against saved amount and provider binding.'}});
        await tx.$executeRaw`UPDATE "PaymentAttempt" SET "status"='PAID',"paymentId"=${o.paymentId},"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${a.id}`;
        outcome='PAID';
      }
    } else if(a.status==='PENDING'&&orders.every(order=>order.status==='PENDING')) {
      await changePaymentStock(tx,ids,o.state==='EXPIRED'?'EXPIRED':'RELEASED');
      await tx.order.updateMany({where:{id:{in:ids},status:'PENDING'},data:{status:'CANCELLED',statusNote:'Payment '+o.state.toLowerCase()+'. Reservation released.'}});
      await tx.$executeRaw`UPDATE "PaymentAttempt" SET "status"=${o.state},"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${a.id}`;
      outcome=o.state;
    } else outcome='RECONCILIATION';
    if(outcome==='RECONCILIATION') {
      // No automatic refund, stock sale or resurrection of a cancelled order.
      if(a.status!=='PAID') {
        await changePaymentStock(tx,ids,'RELEASED');
        await tx.order.updateMany({where:{id:{in:ids},status:'PENDING'},data:{status:'CANCELLED',statusNote:'Payment reconciliation required. No automatic fulfilment/refund.'}});
        await tx.$executeRaw`UPDATE "PaymentAttempt" SET "status"='RECONCILIATION',"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${a.id}`;
      }
      await tx.$executeRaw`INSERT INTO "PaymentReconciliation" ("provider","eventId","attemptId","reason","observedPaymentId","observedState","observedAmount","observedCurrency") VALUES (${o.provider},${o.eventId},${a.id},'TERMINAL_STATE_OR_RESERVATION_CONFLICT',${o.paymentId ?? null},${o.state},${o.amount},${o.currency.toUpperCase()})`;
    }
    await tx.$executeRaw`INSERT INTO "PaymentEvent" ("provider","eventId","attemptId","fingerprint","outcome") VALUES (${o.provider},${o.eventId},${a.id},${fingerprint},${outcome})`;
    return {outcome,replayed:false,orderIds:ids};
  },{maxWait:5000,timeout:10000});
}
