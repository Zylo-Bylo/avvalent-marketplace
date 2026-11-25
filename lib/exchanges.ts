import {cancellationBlocksProgress} from './exchange-cancellation';
import {createHash,randomUUID} from 'node:crypto';
import type {Prisma} from '@prisma/client';
import {prisma} from './prisma';
import {readCommercialSnapshot} from './commercial-policy';
import {ExchangeError,priceDifference,canReadExchange,createExchangeDocument,exchangeText,transitionExchange,type ExchangeActor,type ExchangeRecord} from './exchange-workflow';
import {admitReplacementLines} from './exchange-variants';

import {localDifferenceMode} from './exchange-local-mode';
export function syntheticDifferenceEnabled(){return localDifferenceMode(process.env);}
export async function exchangeActor(userId:string):Promise<ExchangeActor> {
  const user=await prisma.user.findUnique({where:{id:userId},select:{id:true,role:true,vendorProfile:{select:{id:true,status:true}}}});
  if(!user||!['CUSTOMER','ADMIN','VENDOR'].includes(user.role))throw new ExchangeError('Unauthorized',401);
  if(user.role==='VENDOR'&&user.vendorProfile?.status!=='APPROVED')throw new ExchangeError('Approved Vendor required',403);
  return {id:user.id,role:user.role,vendorId:user.vendorProfile?.id};
}
function canonical(value:unknown):unknown {
  if(value instanceof Date)return value.toISOString();
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)]));
  return value;
}
export function exchangeSourceFingerprint(order:{id:string;userId:string;vendorId:string|null;status:string;totalAmount:number;commercialSnapshot:unknown;items:{id:string}[]}) {
  return createHash('sha256').update(JSON.stringify(canonical({id:order.id,userId:order.userId,vendorId:order.vendorId,status:order.status,totalAmount:order.totalAmount,
    commercialSnapshot:order.commercialSnapshot,items:[...order.items].sort((a,b)=>a.id.localeCompare(b.id))}))).digest('hex');
}
export function publicExchange(row:ExchangeRecord) {
  const d=row.document;
  return {id:row.id,orderId:row.orderId,status:row.status,version:row.version,fault:d.requestedFault,reason:d.reason,quantities:d.quantities,
    charges:d.charges,approval:d.approval,payment:d.payment,vendorAcknowledgement:d.vendorAcknowledgement,pickup:d.pickup,replacement:d.replacement,
    pickupProof:d.pickupProof,deliveryProof:d.deliveryProof,completedAt:d.completedAt,rejection:d.rejection,
    bookedCancellation:d.bookedCancellation,progressBlocked:cancellationBlocksProgress(d.bookedCancellation),localCancellationEnabled:syntheticDifferenceEnabled(),priceDifference:d.priceDifference,cancellation:d.cancellation,realFinancialExecution:false,requiresQualityCheck:d.requiresQualityCheck,qualityCheck:d.qualityCheck,
    replacementLines:d.replacementLines?.map(({vendorBase,...visible})=>visible),
    financialPosting:'PENDING_FINANCE_SEPARATE_FROM_ORIGINAL_SETTLEMENT',returnedGoodsDisposition:d.qualityCheck?.disposition==='RESTOCK'?'QC_PASSED_RESTOCKED':'QUARANTINED_NOT_RESTOCKED'};
}
async function replacementAdmission(tx:Prisma.TransactionClient,document:ExchangeRecord['document'],requested:unknown){
  const productIds=[...new Set(document.sourceSnapshot.lines.map(l=>l.productId))];
  const [products,variants,inventories]=await Promise.all([
    tx.product.findMany({where:{id:{in:productIds}},select:{id:true,vendorId:true,price:true,vendorPrice:true,inventory:true}}),
    tx.productVariant.findMany({where:{productId:{in:productIds}},select:{id:true,productId:true,price:true,vendorPrice:true,sku:true,sizeLabel:true,color:true,stockQuantity:true,status:true}}),
    tx.inventory.findMany({where:{productId:{in:productIds},vendorId:document.sourceSnapshot.vendorId},select:{productId:true,availableStock:true}}),
  ]);
  const lines=admitReplacementLines(document.sourceSnapshot,document.quantities,requested,products,variants,syntheticDifferenceEnabled());
  for(const productId of productIds){const q=lines.filter(l=>l.productId===productId).reduce((s,l)=>s+l.quantity,0);if(q&&(!inventories.some(i=>i.productId===productId&&i.availableStock>=q)))throw new ExchangeError('Replacement inventory unavailable');}
  return lines;
}
export async function listExchanges(actor:ExchangeActor) {
  const rows=actor.role==='ADMIN'?await prisma.$queryRaw<ExchangeRecord[]>`SELECT * FROM "ExchangeRequest" ORDER BY "createdAt" DESC LIMIT 100`:
    actor.role==='VENDOR'?await prisma.$queryRaw<ExchangeRecord[]>`SELECT * FROM "ExchangeRequest" WHERE "vendorId"=${actor.vendorId!} ORDER BY "createdAt" DESC LIMIT 100`:
      await prisma.$queryRaw<ExchangeRecord[]>`SELECT * FROM "ExchangeRequest" WHERE "userId"=${actor.id} ORDER BY "createdAt" DESC LIMIT 100`;
  // Scalar parameters avoid cross-generated-client nested SQL fragment binding.
  const events=rows.length?await prisma.$queryRaw<{exchangeId:string;version:number;action:string;createdAt:string}[]>`
    SELECT e."exchangeId",e."version",e."action",to_char(e."createdAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt" FROM "ExchangeEvent" e
    WHERE e."exchangeId" IN (
      SELECT r."id" FROM "ExchangeRequest" r WHERE
        ${actor.role}='ADMIN' OR (${actor.role}='CUSTOMER' AND r."userId"=${actor.id}) OR
        (${actor.role}='VENDOR' AND r."vendorId"=${actor.vendorId??''})
      ORDER BY r."createdAt" DESC LIMIT 100
    ) ORDER BY e."version"`:[];
  return rows.map(row=>({...publicExchange(row),events:events.filter(e=>e.exchangeId===row.id)}));
}
export async function requestExchange(actor:ExchangeActor,input:Record<string,unknown>) {
  if(actor.role!=='CUSTOMER')throw new ExchangeError('Ordering Customer required',403);
  const orderId=exchangeText(input.orderId,'order ID');
  const requestKey=exchangeText(input.requestKey,'request key',8,100);
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id"=${orderId} FOR UPDATE`;
    const order=await tx.order.findUnique({where:{id:orderId},include:{items:true}});
    if(!order||order.userId!==actor.id)throw new ExchangeError('Order not found',404);
    if(order.status!=='DELIVERED'||!order.vendorId)throw new ExchangeError('Delivered vendor order required');
    const prior=await tx.$queryRaw<ExchangeRecord[]>`SELECT * FROM "ExchangeRequest" WHERE "orderId"=${orderId}`;
    if(prior.length)throw new ExchangeError('An exchange already exists for this order. Reopen it; do not submit again.');
    const snapshot=readCommercialSnapshot(order.commercialSnapshot);
    if(snapshot.vendorId!==order.vendorId||snapshot.total!==order.totalAmount)throw new ExchangeError('Saved order policy mismatch');
    for(const line of snapshot.lines){
      const matches=order.items.filter(i=>i.productId===line.productId&&(i.variantId??null)===line.variantId);
      if(matches.reduce((s,i)=>s+i.quantity,0)!==line.quantity)throw new ExchangeError('Saved order line mismatch');
    }
    const document=createExchangeDocument({snapshot,fingerprint:exchangeSourceFingerprint(order),fault:input.fault,quantities:input.quantities,reason:input.reason,chargesAccepted:input.chargesAccepted});
    document.replacementLines=await replacementAdmission(tx,document,input.replacementVariantIds);
    document.priceDifference=priceDifference(document.sourceSnapshot,document.replacementLines);
    const id=randomUUID();
    await tx.$executeRaw`INSERT INTO "ExchangeRequest" ("id","orderId","userId","vendorId","status","version","document") VALUES (${id},${orderId},${actor.id},${order.vendorId},'REQUESTED',1,${JSON.stringify(document)}::jsonb)`;
    await tx.$executeRaw`INSERT INTO "ExchangeEvent" ("id","exchangeId","version","requestKey","actorId","action","evidence") VALUES (${randomUUID()},${id},1,${requestKey},${actor.id},'REQUEST',${JSON.stringify({charges:document.charges,quantities:document.quantities,reason:document.reason})}::jsonb)`;
    return publicExchange({id,orderId,userId:actor.id,vendorId:order.vendorId,status:'REQUESTED',version:1,document});
  });
}
async function replacementStock(tx:Prisma.TransactionClient,row:ExchangeRecord,actorId:string){
  const lines=row.document.replacementLines??row.document.sourceSnapshot.lines.map((l,i)=>({...l,quantity:row.document.quantities[i]}));
  for(const productId of [...new Set(lines.map(l=>l.productId))].sort()){
    const quantity=lines.reduce((sum,l)=>sum+(l.productId===productId?l.quantity:0),0);
    if(!quantity)continue;
    const inventories=await tx.$queryRaw<{id:string;currentStock:number;availableStock:number;lowStockThreshold:number;criticalStockThreshold:number}[]>`SELECT "id","currentStock","availableStock","lowStockThreshold","criticalStockThreshold" FROM "Inventory" WHERE "productId"=${productId} AND "vendorId"=${row.vendorId} FOR UPDATE`;
    const inventory=inventories[0];
    if(!inventory||inventory.availableStock<quantity||inventory.currentStock<quantity)throw new ExchangeError('Replacement inventory unavailable');
    const product=await tx.product.findUnique({where:{id:productId},select:{vendorId:true,inventory:true}});
    if(!product||product.vendorId!==row.vendorId||product.inventory<quantity)throw new ExchangeError('Replacement product stock unavailable');
    for(let i=0;i<lines.length;i++){
      const line=lines[i],q=line.quantity;
      if(line.productId!==productId||!line.variantId||!q)continue;
      const changed=await tx.$executeRaw`UPDATE "ProductVariant" SET "stockQuantity"="stockQuantity"-${q},"status"=CASE WHEN "stockQuantity"-${q}=0 THEN 'OUT_OF_STOCK' WHEN "stockQuantity"-${q} <= "lowStockThreshold" THEN 'LOW_STOCK' ELSE 'IN_STOCK' END,"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${line.variantId} AND "productId"=${productId} AND "stockQuantity">=${q}`;
      if(changed!==1)throw new ExchangeError('Replacement variant stock unavailable');
    }
    const available=inventory.availableStock-quantity;
    const stockStatus=available===0?'OUT_OF_STOCK':available<=inventory.criticalStockThreshold?'CRITICAL_STOCK':available<=inventory.lowStockThreshold?'LOW_STOCK':'IN_STOCK';
    await tx.inventory.update({where:{id:inventory.id},data:{currentStock:{decrement:quantity},availableStock:{decrement:quantity},stockStatus,lastStockUpdatedAt:new Date()}});
    await tx.product.update({where:{id:productId},data:{inventory:{decrement:quantity}}});
    await tx.stockMovement.create({data:{id:randomUUID(),productId,vendorId:row.vendorId,type:'STOCK_REMOVED',quantity,oldStock:inventory.currentStock,newStock:inventory.currentStock-quantity,reason:`Exchange replacement ${row.id}`,adjustedByUserId:actorId}});
  }
}
async function restockQcReturn(tx:Prisma.TransactionClient,row:ExchangeRecord,actorId:string){
  const lines=row.document.sourceSnapshot.lines;
  for(const productId of [...new Set(lines.map(l=>l.productId))].sort()){
    const q=lines.reduce((sum,l,i)=>sum+(l.productId===productId?row.document.quantities[i]:0),0);if(!q)continue;
    const inventories=await tx.$queryRaw<{id:string;currentStock:number;availableStock:number;lowStockThreshold:number;criticalStockThreshold:number}[]>`SELECT "id","currentStock","availableStock","lowStockThreshold","criticalStockThreshold" FROM "Inventory" WHERE "productId"=${productId} AND "vendorId"=${row.vendorId} FOR UPDATE`;
    const inventory=inventories[0];if(!inventory)throw new ExchangeError('Returned product inventory unavailable');
    const product=await tx.product.findUnique({where:{id:productId},select:{vendorId:true}});if(product?.vendorId!==row.vendorId)throw new ExchangeError('Returned product ownership mismatch');
    for(let i=0;i<lines.length;i++){
      const line=lines[i],quantity=row.document.quantities[i];if(line.productId!==productId||!quantity||!line.variantId)continue;
      const changed=await tx.$executeRaw`UPDATE "ProductVariant" SET "stockQuantity"="stockQuantity"+${quantity},"status"=CASE WHEN "stockQuantity"+${quantity} <= "lowStockThreshold" THEN 'LOW_STOCK' ELSE 'IN_STOCK' END,"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${line.variantId} AND "productId"=${productId}`;
      if(changed!==1)throw new ExchangeError('Returned source variant unavailable for restock');
    }
    const available=inventory.availableStock+q;
    const stockStatus=available<=inventory.criticalStockThreshold?'CRITICAL_STOCK':available<=inventory.lowStockThreshold?'LOW_STOCK':'IN_STOCK';
    await tx.inventory.update({where:{id:inventory.id},data:{currentStock:{increment:q},availableStock:{increment:q},stockStatus,lastStockUpdatedAt:new Date()}});
    await tx.product.update({where:{id:productId},data:{inventory:{increment:q}}});
    await tx.stockMovement.create({data:{id:randomUUID(),productId,vendorId:row.vendorId,type:'STOCK_ADDED',quantity:q,oldStock:inventory.currentStock,newStock:inventory.currentStock+q,reason:`Exchange QC return ${row.id}`,adjustedByUserId:actorId}});
  }
}
export async function advanceExchange(actor:ExchangeActor,id:string,input:Record<string,unknown>) {
  const requestKey=exchangeText(input.requestKey,'request key',8,100);
  return prisma.$transaction(async tx=>{
    const rows=await tx.$queryRaw<ExchangeRecord[]>`SELECT * FROM "ExchangeRequest" WHERE "id"=${id} FOR UPDATE`;
    const row=rows[0];
    if(!row||!canReadExchange(row,actor))throw new ExchangeError('Exchange not found',404);
    const duplicates=await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "ExchangeEvent" WHERE "exchangeId"=${id} AND "requestKey"=${requestKey}`;
    if(duplicates.length)throw new ExchangeError('Action already recorded. Reload the exchange.');
    await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id"=${row.orderId} FOR SHARE`;
    const order=await tx.order.findUnique({where:{id:row.orderId},include:{items:true}});
    if(!order||exchangeSourceFingerprint(order)!==row.document.sourceFingerprint)throw new ExchangeError('Original order snapshot changed. Review required.');
    const next=transitionExchange(row,actor,input,undefined,syntheticDifferenceEnabled());
    if((next.action==='APPROVE'||next.action==='DISPATCH_REPLACEMENT')&&row.document.replacementLines){
      const ids=row.document.sourceSnapshot.lines.map((l,i)=>row.document.replacementLines!.find(r=>r.lineIndex===i)?.variantId??l.variantId);
      const current=await replacementAdmission(tx,row.document,ids);
      if(current.some((l,i)=>l.variantId!==row.document.replacementLines![i]?.variantId||l.sku!==row.document.replacementLines![i]?.sku||l.unitPrice!==row.document.replacementLines![i]?.unitPrice||l.vendorBase!==row.document.replacementLines![i]?.vendorBase))throw new ExchangeError('Replacement selection changed. Review required.');
    }
    if(next.action==='RECORD_RETURN_QC'&&next.document.qualityCheck?.disposition==='RESTOCK')await restockQcReturn(tx,row,actor.id);
    if(next.action==='DISPATCH_REPLACEMENT')await replacementStock(tx,row,actor.id);
    await tx.$executeRaw`UPDATE "ExchangeRequest" SET "status"=${next.status},"version"="version"+1,"document"=${JSON.stringify(next.document)}::jsonb,"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${id} AND "version"=${row.version}`;
    await tx.$executeRaw`INSERT INTO "ExchangeEvent" ("id","exchangeId","version","requestKey","actorId","action","evidence") VALUES (${randomUUID()},${id},${row.version+1},${requestKey},${actor.id},${next.action},${JSON.stringify({bookedCancellation:next.document.bookedCancellation,priceDifference:next.document.priceDifference,cancellation:next.document.cancellation,status:next.status,pickup:next.document.pickup,replacement:next.document.replacement,pickupProof:next.document.pickupProof,deliveryProof:next.document.deliveryProof,payment:next.document.payment,approval:next.document.approval,qualityCheck:next.document.qualityCheck,replacementLines:next.document.replacementLines})}::jsonb)`;
    return publicExchange({...row,status:next.status,version:row.version+1,document:next.document});
  });
}
