import {randomUUID} from 'node:crypto';
import {isPostgres,prisma} from './prisma';
import {changePaymentStock,lockPaymentOrders} from './payment-stock';
import {aggregateStockUnits,stockUnitKey,type StockUnit} from './stock-sale-evidence';

type Sale = StockUnit & {id:string;orderId:string;saleMovementId:string;variantKey:string};
type Movement = {id:string;orderId:string;productId:string;warehouseId:string|null;type:string;quantity:number;oldStock:number;newStock:number};
type Restore = {id:string;saleEvidenceId:string;restoreMovementId:string;quantity:number};
type Inventory = {id:string;productId:string;vendorId:string;warehouseId?:string|null;variantId?:string|null;currentStock:number;reservedStock:number;damagedStock?:number;lowStockThreshold:number;criticalStockThreshold:number;allowBackorder:boolean;isPreOrder:boolean};
export type StockRestorationResult = {outcome:'RESTORED'|'ALREADY_RESTORED'|'RECONCILIATION'|'NOT_RESELLABLE';restoredQuantity:number;reason?:string};

export async function restoreProvenStock(orderId:string,reason?:string):Promise<StockRestorationResult> {
  return prisma.$transaction(async tx=>{
    await lockPaymentOrders(tx,[orderId]);
    const order=await tx.order.findUnique({where:{id:orderId},include:{items:true}});
    if(!order)throw Error('Order not found');
    if(order.status==='RETURNED') {
      const receipts=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "ReturnReceipt" WHERE "orderId"=${orderId} LIMIT 1`;
      if(receipts.length)return {outcome:'RECONCILIATION',restoredQuantity:0,reason:'RETURN_RECEIPT_QC_OWNS_STOCK'};
    }
    const reconcile=async(code:string):Promise<StockRestorationResult>=>{
      await tx.$executeRaw`INSERT INTO "StockRestorationReconciliation" ("orderId","reason") VALUES (${orderId},${code}) ON CONFLICT ("orderId") DO NOTHING`;
      return {outcome:'RECONCILIATION',restoredQuantity:0,reason:code};
    };
    const pending=await tx.$queryRaw<{reason:string}[]>`SELECT "reason" FROM "StockRestorationReconciliation" WHERE "orderId"=${orderId}`;
    if(pending[0])return {outcome:'RECONCILIATION',restoredQuantity:0,reason:pending[0].reason};
    // Exchange stock has its own lifecycle; it cannot be silently counted as
    // an un-restored original sale until its per-unit proof is reconciled.
    const exchange=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "ExchangeRequest" WHERE "orderId"=${orderId} LIMIT 1`;
    if(exchange.length)return reconcile('EXCHANGE_STOCK_REQUIRES_RECONCILIATION');
    let expected:StockUnit[];
    try {expected=aggregateStockUnits(order.items);}catch{return reconcile('INVALID_SAVED_ORDER_UNITS');}
    const sales = isPostgres
      ? await tx.$queryRaw<Sale[]>`SELECT * FROM "StockSaleEvidence" WHERE "orderId"=${orderId} ORDER BY "productId","variantKey" FOR UPDATE`
      : await tx.$queryRaw<Sale[]>`SELECT * FROM "StockSaleEvidence" WHERE "orderId"=${orderId} ORDER BY "productId","variantKey"`;
    const movements=await tx.$queryRaw<Movement[]>`SELECT "id","orderId","productId","warehouseId","type","quantity","oldStock","newStock" FROM "StockMovement" WHERE "orderId"=${orderId} AND "type" IN ('ORDER_PLACED','ORDER_RETURNED','ORDER_CANCELLED')`;
    if(!sales.length) {
      // Releasing an unsold checkout hold is not a restoration. Admit only a
      // cancelled order with no sale/restore movements and consistent counters.
      const held=await tx.$queryRaw<{productId:string;quantity:number}[]>`SELECT "productId","quantity" FROM "StockReservation" WHERE "orderId"=${orderId} AND "status"='RESERVED'`;
      if(order.status==='CANCELLED'&&!movements.length&&held.length) {
        for(const productId of [...new Set(expected.map(u=>u.productId))].sort()) {
          const rows = isPostgres
            ? await tx.$queryRaw<Inventory[]>`SELECT * FROM "Inventory" WHERE "productId"=${productId} FOR UPDATE`
            : await tx.$queryRaw<Inventory[]>`SELECT * FROM "Inventory" WHERE "productId"=${productId}`;
          const product=await tx.product.findUnique({where:{id:productId},select:{inventory:true}});
          if(!rows[0]||!product||product.inventory!==rows[0].currentStock||rows[0].reservedStock<held.filter(r=>r.productId===productId).reduce((sum,r)=>sum+r.quantity,0))return reconcile('UNSOLD_RESERVATION_REQUIRES_REVIEW');
        }
        await changePaymentStock(tx,[orderId],'RELEASED');
      }
      return reconcile('NO_COMMITTED_SALE_EVIDENCE');
    }
    const expectedByKey=new Map(expected.map(u=>[stockUnitKey(u),u.quantity]));
    if(sales.length!==expected.length||sales.some(s=>!Number.isSafeInteger(s.quantity)||s.quantity<=0||s.variantKey!==(s.variantId??'')||expectedByKey.get(stockUnitKey(s))!==s.quantity))return reconcile('INCOMPLETE_OR_MISMATCHED_SALE_UNITS');
    const saleMovements=movements.filter(m=>m.type==='ORDER_PLACED'),saleIds=new Set(sales.map(s=>s.saleMovementId));
    if(saleMovements.length!==saleIds.size||saleMovements.some(m=>m.quantity<=0||m.oldStock-m.newStock!==m.quantity||sales.filter(s=>s.saleMovementId===m.id).reduce((sum,s)=>sum+s.quantity,0)!==m.quantity||sales.some(s=>s.saleMovementId===m.id&&s.productId!==m.productId)))return reconcile('SALE_MOVEMENT_PROOF_MISMATCH');
    // A FK may point at another order's movement: verify identity, not just existence.
    if(sales.some(s=>!saleMovements.some(m=>m.id===s.saleMovementId&&m.orderId===orderId&&m.productId===s.productId)))return reconcile('SALE_MOVEMENT_PROOF_MISMATCH');
    const restores=await tx.$queryRaw<Restore[]>`SELECT r.* FROM "StockRestoreEvidence" r JOIN "StockSaleEvidence" s ON s."id"=r."saleEvidenceId" WHERE s."orderId"=${orderId}`;
    const restoreMovements=movements.filter(m=>m.type!=='ORDER_PLACED');
    if(restoreMovements.some(m=>m.quantity<=0||m.newStock-m.oldStock!==m.quantity||restores.filter(r=>r.restoreMovementId===m.id).reduce((sum,r)=>sum+r.quantity,0)!==m.quantity)||restores.some(r=>!Number.isSafeInteger(r.quantity)||r.quantity<=0||!restoreMovements.some(m=>m.id===r.restoreMovementId&&m.productId===sales.find(s=>s.id===r.saleEvidenceId)?.productId)))return reconcile('RESTORE_MOVEMENT_PROOF_MISMATCH');
    const remaining=sales.map(s=>({...s,remaining:s.quantity-restores.filter(r=>r.saleEvidenceId===s.id).reduce((sum,r)=>sum+r.quantity,0)}));
    if(remaining.some(s=>s.remaining<0))return reconcile('RESTORE_EXCEEDS_COMMITTED_SALE');
    const eligible=remaining.filter(s=>s.remaining>0);
    if(!eligible.length)return {outcome:'ALREADY_RESTORED',restoredQuantity:0};
    const productIds=[...new Set(eligible.map(s=>s.productId))].sort(),inventories=new Map<string,Inventory>();
    for(const productId of productIds) {
      const rows = isPostgres
        ? await tx.$queryRaw<Inventory[]>`SELECT * FROM "Inventory" WHERE "productId"=${productId} FOR UPDATE`
        : await tx.$queryRaw<Inventory[]>`SELECT * FROM "Inventory" WHERE "productId"=${productId}`;
      const product=await tx.product.findUnique({where:{id:productId},select:{inventory:true}});
      if(!rows[0]||!product||product.inventory!==rows[0].currentStock)return reconcile('CURRENT_INVENTORY_REQUIRES_REVIEW');
      if(eligible.filter(s=>s.productId===productId).some(s=>(saleMovements.find(m=>m.id===s.saleMovementId)?.warehouseId??null)!==(rows[0].warehouseId??null)))return reconcile('CURRENT_INVENTORY_WAREHOUSE_CHANGED');
      inventories.set(productId,rows[0]);
    }
    const variantIds=[...new Set(eligible.flatMap(s=>s.variantId?[s.variantId]:[]))].sort();
    for(const variantId of variantIds) {
      const rows = isPostgres
        ? await tx.$queryRaw<{productId:string;stockQuantity:number}[]>`SELECT "productId","stockQuantity" FROM "ProductVariant" WHERE "id"=${variantId} FOR UPDATE`
        : await tx.$queryRaw<{productId:string;stockQuantity:number}[]>`SELECT "productId","stockQuantity" FROM "ProductVariant" WHERE "id"=${variantId}`;
      if(!rows[0]||rows[0].stockQuantity<0||eligible.some(s=>s.variantId===variantId&&s.productId!==rows[0].productId))return reconcile('CURRENT_VARIANT_REQUIRES_REVIEW');
    }
    // All evidence and stock rows are admitted before the first quantity write.
    for(const variantId of variantIds) {
      const quantity=eligible.filter(s=>s.variantId===variantId).reduce((sum,s)=>sum+s.remaining,0);
      await tx.$executeRaw`UPDATE "ProductVariant" SET "stockQuantity"="stockQuantity"+${quantity},"status"=CASE WHEN "stockQuantity"+${quantity}<=0 THEN 'OUT_OF_STOCK' WHEN "stockQuantity"+${quantity}<= "lowStockThreshold" THEN 'LOW_STOCK' ELSE 'IN_STOCK' END,"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${variantId}`;
    }
    for(const productId of productIds) {
      const units=eligible.filter(s=>s.productId===productId),quantity=units.reduce((sum,s)=>sum+s.remaining,0),inv=inventories.get(productId)!;
      const current=inv.currentStock+quantity,available=Math.max(0,current-inv.reservedStock-(inv.damagedStock??0));
      const status=inv.isPreOrder?'PRE_ORDER':available<=0?(inv.allowBackorder?'BACKORDER':'OUT_OF_STOCK'):available<=inv.criticalStockThreshold?'CRITICAL_STOCK':available<=inv.lowStockThreshold?'LOW_STOCK':'IN_STOCK';
      await tx.$executeRaw`UPDATE "Inventory" SET "currentStock"=${current},"availableStock"=${available},"stockStatus"=${status},"lastStockUpdatedAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${inv.id}`;
      await tx.product.update({where:{id:productId},data:{inventory:current}});
      const movementId=randomUUID(),type=order.status==='RETURNED'?'ORDER_RETURNED':'ORDER_CANCELLED';
      await tx.$executeRaw`INSERT INTO "StockMovement" ("id","productId","vendorId","warehouseId","variantId","reasonCode","orderId","type","quantity","oldStock","newStock","reason","createdAt") VALUES (${movementId},${productId},${inv.vendorId},${inv.warehouseId??null},${inv.variantId??null},'ORDER_RETURN',${orderId},${type},${quantity},${inv.currentStock},${current},${reason||'Restored only proven unsatisfied sale units.'},CURRENT_TIMESTAMP)`;
      for(const unit of units)await tx.$executeRaw`INSERT INTO "StockRestoreEvidence" ("id","saleEvidenceId","restoreMovementId","quantity") VALUES (${randomUUID()},${unit.id},${movementId},${unit.remaining})`;
    }
    return {outcome:'RESTORED',restoredQuantity:eligible.reduce((sum,s)=>sum+s.remaining,0)};
  },{maxWait:5000,timeout:10000});
}
