import {randomUUID} from 'node:crypto';
import {prisma} from './prisma';
import {savedVendorAmount} from './saved-vendor-amount';
import {rebuildVendorWallet} from './payouts';
import {isReturnStatus} from './returns';

export class RefundTransitionError extends Error {constructor(message:string,public status=409){super(message);}}
type RefundRow={id:string;orderId:string;status:string;reason:string|null};
type Operation={returnId:string;orderId:string;vendorId:string;amount:number;refundReference:string};
export async function transitionRefund(id:string,input:{status:unknown;adminNote?:unknown;refundReference?:unknown}){
  if(!isReturnStatus(input.status))throw new RefundTransitionError('Invalid refund status',400);
  const status=input.status,note=typeof input.adminNote==='string'?input.adminNote.trim():'',reference=typeof input.refundReference==='string'?input.refundReference.trim():'';
  if(note.length>2000||reference.length>160||/[\u0000-\u001f]/.test(reference))throw new RefundTransitionError('Invalid refund note/reference',400);
  return prisma.$transaction(async tx=>{
    const rows=await tx.$queryRaw<RefundRow[]>`SELECT "id","orderId","status","reason" FROM "ReturnRefundRequest" WHERE "id"=${id} FOR UPDATE`;
    const row=rows[0];if(!row)throw new RefundTransitionError('Return request not found',404);
    const receipts=await tx.$queryRaw<Operation[]>`SELECT * FROM "ReturnRefundOperation" WHERE "returnId"=${id}`;
    if(receipts[0]){
      if(status!=='REFUNDED'||receipts[0].orderId!==row.orderId||receipts[0].refundReference!==reference)throw new RefundTransitionError('Refund already committed; conflicting transition/reference requires reconciliation.');
      return {message:'Refund operation already recorded.',operation:receipts[0],replayed:true};
    }
    if(row.status==='REFUNDED')throw new RefundTransitionError('Historical refunded record has no operation receipt; reconciliation required.');
    if(row.status==='REJECTED'&&status!=='REJECTED')throw new RefundTransitionError('Rejected return requires separate review.');
    await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id"=${row.orderId} FOR UPDATE`;
    const order=await tx.order.findUnique({where:{id:row.orderId},include:{items:true}});
    if(!order)throw new RefundTransitionError('Order not found',404);
    if(order.commercialSnapshot&&(status==='REFUNDED'||status==='REFUND_PENDING'))throw new RefundTransitionError('Commercial return settlement requires reviewed Finance mapping. No refund status or ledger changed.');
    // Validate before any status/adjustment/wallet write; explicit zero is valid.
    const amount=status==='REFUNDED'||status==='REFUND_PENDING'?savedVendorAmount(order.items):null;
    if(status==='PENDING'&&row.status!=='PENDING')throw new RefundTransitionError('Return cannot move backwards to pending.');
    if(status===row.status)return {message:'Return status already recorded.',replayed:true};
    let operation:Operation|undefined;
    if(status==='REFUNDED'){
      if(!order.vendorId)throw new RefundTransitionError('Saved Vendor identity missing.');
      await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id"=${order.vendorId} FOR UPDATE`;
      const oldAdjustments=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "RefundAdjustment" WHERE "orderId"=${order.id}`;
      const oldLedger=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "VendorLedger" WHERE "orderId"=${order.id} AND "type"='REFUND_DEBIT'`;
      if(oldAdjustments.length||oldLedger.length)throw new RefundTransitionError('Existing refund data without this operation receipt requires reconciliation.');
      const wallets=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "VendorWallet" WHERE "vendorId"=${order.vendorId} FOR UPDATE`;
      if(!wallets.length)await tx.$executeRaw`INSERT INTO "VendorWallet" ("id","vendorId","createdAt","updatedAt") VALUES (${randomUUID()},${order.vendorId},CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`;
      const previous=await tx.$queryRaw<{balanceAfter:number}[]>`SELECT "balanceAfter" FROM "VendorLedger" WHERE "vendorId"=${order.vendorId} ORDER BY "createdAt" DESC,"id" DESC LIMIT 1`;
      const adjustmentId=randomUUID(),ledgerId=randomUUID(),reason=note||row.reason||'Recorded legacy refund';
      await tx.$executeRaw`INSERT INTO "RefundAdjustment" ("id","vendorId","orderId","refundAmount","reason","adjustedFromPayout","createdAt","updatedAt") VALUES (${adjustmentId},${order.vendorId},${order.id},${amount!},${reason},true,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`;
      // Preserve the existing saved-amount ledger formula; no new fee/tax rule.
      await tx.$executeRaw`INSERT INTO "VendorLedger" ("id","vendorId","orderId","type","creditAmount","debitAmount","balanceAfter","note","createdAt") VALUES (${ledgerId},${order.vendorId},${order.id},'REFUND_DEBIT',0,${amount!},${Math.max(0,(previous[0]?.balanceAfter??0)-amount!)},${reason},CURRENT_TIMESTAMP)`;
      await tx.$executeRaw`INSERT INTO "ReturnRefundOperation" ("returnId","orderId","vendorId","amount","adjustmentId","ledgerId","refundReference") VALUES (${id},${order.id},${order.vendorId},${amount!},${adjustmentId},${ledgerId},${reference})`;
      operation={returnId:id,orderId:order.id,vendorId:order.vendorId,amount:amount!,refundReference:reference};
    }
    await tx.$executeRaw`UPDATE "ReturnRefundRequest" SET "status"=${status},"adminNote"=${note||null},"refundReference"=${reference||null},"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${id}`;
    if(status==='REFUNDED'||status==='REFUND_PENDING')await tx.order.update({where:{id:row.orderId},data:{status:'RETURNED',statusNote:status==='REFUNDED'?'Refund recorded.':'Return approved. Refund is pending.'}});
    if(status==='REJECTED')await tx.order.update({where:{id:row.orderId},data:{statusNote:note||'Return request rejected by admin.'}});
    if(operation)await rebuildVendorWallet(operation.vendorId,tx);
    return {message:`Return request updated to ${status}.`,operation,replayed:false};
  },{maxWait:5000,timeout:10000});
}
