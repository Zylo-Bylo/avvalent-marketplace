import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { isPostgres } from './prisma';
import {recordStockSale} from './stock-sale-evidence';

type Tx = Prisma.TransactionClient;
type Reservation = {id:string;orderId:string;productId:string;quantity:number};
type Inventory = {id:string;productId:string;vendorId:string;warehouseId?:string|null;variantId?:string|null;currentStock:number;reservedStock:number;damagedStock?:number;lowStockThreshold:number;criticalStockThreshold:number;allowBackorder:boolean;isPreOrder:boolean};

// SQLite serializes writers. Take its writer lock before reading order or stock.
export async function lockPaymentOrders(tx: Tx, ids: string[]) {
  if (!isPostgres) {
    await tx.$executeRaw`UPDATE "Order" SET "id" = "id" WHERE 1 = 0`;
    return;
  }
  for (const id of [...ids].sort()) {
    await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${id} FOR UPDATE`;
  }
}

export function inventoryRowLock() {
  return isPostgres ? Prisma.sql`FOR UPDATE` : Prisma.empty;
}

export function reservationExpired() {
  return isPostgres
    ? Prisma.sql`"expiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC')`
    : Prisma.sql`CASE WHEN typeof("expiresAt") IN ('integer', 'real')
        THEN julianday("expiresAt" / 1000.0, 'unixepoch')
        ELSE julianday("expiresAt") END <= julianday('now')`;
}

// Caller owns the Order locks. Inventory is always locked in product-ID order.
export async function changePaymentStock(tx:Tx, ids:string[], action:'SOLD'|'RELEASED'|'EXPIRED') {
  if(!ids.length)throw Error('PAYMENT_ORDER_SELECTION_REQUIRED');
  // Keep dialect syntax in the template, never in an interpolated Sql object.
  // JSON encodes the ID list as one bound value in both drivers; no ID becomes SQL.
  const orderIds = JSON.stringify(ids);
  const reservations = isPostgres
    ? await tx.$queryRaw<Reservation[]>`SELECT "id","orderId","productId","quantity" FROM "StockReservation" WHERE "orderId" IN (SELECT jsonb_array_elements_text(CAST(${orderIds} AS JSONB))) AND "status"='RESERVED' ORDER BY "productId","id" FOR UPDATE`
    : await tx.$queryRaw<Reservation[]>`SELECT "id","orderId","productId","quantity" FROM "StockReservation" WHERE "orderId" IN (SELECT value FROM json_each(${orderIds})) AND "status"='RESERVED' ORDER BY "productId","id"`;
  const items = await tx.orderItem.findMany({where:{orderId:{in:ids}},select:{orderId:true,productId:true,variantId:true,quantity:true}});
  const products = [...new Set([...items.map(i=>i.productId),...reservations.map(r=>r.productId)])].sort();
  const inventories = new Map<string,Inventory>();
  for (const id of products) {
    const rows = isPostgres
      ? await tx.$queryRaw<Inventory[]>`SELECT * FROM "Inventory" WHERE "productId"=${id} FOR UPDATE`
      : await tx.$queryRaw<Inventory[]>`SELECT * FROM "Inventory" WHERE "productId"=${id}`;
    if (!rows[0]) throw Error('PAYMENT_INVENTORY_MISSING');
    inventories.set(id,rows[0]);
  }
  if (action==='SOLD') {
    for (const productId of products) {
      const quantity=items.filter(i=>i.productId===productId).reduce((s,i)=>s+i.quantity,0);
      const reserved=reservations.filter(r=>r.productId===productId).reduce((s,r)=>s+r.quantity,0);
      const inv=inventories.get(productId)!;
      if (quantity<=0 || quantity!==reserved || inv.currentStock-(inv.damagedStock??0)<quantity || inv.reservedStock<reserved) return false;
      for(const orderId of ids) {
        const expected=items.filter(i=>i.orderId===orderId&&i.productId===productId).reduce((sum,i)=>sum+i.quantity,0);
        const actual=reservations.filter(r=>r.orderId===orderId&&r.productId===productId).reduce((sum,r)=>sum+r.quantity,0);
        if(expected!==actual)return false;
      }
    }
    const variants=[...new Set(items.flatMap(i=>i.variantId?[i.variantId]:[]))].sort();
    for (const id of variants) {
      type Variant = {stockQuantity:number;lowStockThreshold:number;productId:string};
      const rows = isPostgres
        ? await tx.$queryRaw<Variant[]>`SELECT "stockQuantity","lowStockThreshold","productId" FROM "ProductVariant" WHERE "id"=${id} FOR UPDATE`
        : await tx.$queryRaw<Variant[]>`SELECT "stockQuantity","lowStockThreshold","productId" FROM "ProductVariant" WHERE "id"=${id}`;
      const quantity=items.filter(i=>i.variantId===id).reduce((s,i)=>s+i.quantity,0);
      if (!rows[0] || rows[0].stockQuantity<quantity || items.some(i=>i.variantId===id&&i.productId!==rows[0].productId)) return false;
    }
    // Read the live DB clock only after acquiring every stock lock.
    const expired = isPostgres
      ? await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "StockReservation" WHERE "orderId" IN (SELECT jsonb_array_elements_text(CAST(${orderIds} AS JSONB))) AND "status"='RESERVED' AND "expiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC') LIMIT 1`
      : await tx.$queryRaw<{id:string}[]>`SELECT "id" FROM "StockReservation" WHERE "orderId" IN (SELECT value FROM json_each(${orderIds})) AND "status"='RESERVED' AND CASE WHEN typeof("expiresAt") IN ('integer', 'real') THEN julianday("expiresAt" / 1000.0, 'unixepoch') ELSE julianday("expiresAt") END <= julianday('now') LIMIT 1`;
    if (expired.length) return false;
    for (const id of variants) {
      const quantity=items.filter(i=>i.variantId===id).reduce((s,i)=>s+i.quantity,0);
      await tx.$executeRaw`UPDATE "ProductVariant" SET "stockQuantity"="stockQuantity"-${quantity},"status"=CASE WHEN "stockQuantity"-${quantity}<=0 THEN 'OUT_OF_STOCK' WHEN "stockQuantity"-${quantity} <= "lowStockThreshold" THEN 'LOW_STOCK' ELSE 'IN_STOCK' END,"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${id}`;
    }
  }
  for (const productId of products) {
    const rows=reservations.filter(r=>r.productId===productId);
    const quantity=rows.reduce((s,r)=>s+r.quantity,0); if (!quantity) continue;
    const inv=inventories.get(productId)!;
    if (inv.reservedStock<quantity) throw Error('PAYMENT_RESERVATION_INCONSISTENT');
    const current=inv.currentStock-(action==='SOLD'?quantity:0),reserved=inv.reservedStock-quantity,available=Math.max(0,current-reserved-(inv.damagedStock??0));
    const status=inv.isPreOrder?'PRE_ORDER':available<=0?(inv.allowBackorder?'BACKORDER':'OUT_OF_STOCK'):available<=inv.criticalStockThreshold?'CRITICAL_STOCK':available<=inv.lowStockThreshold?'LOW_STOCK':'IN_STOCK';
    await tx.$executeRaw`UPDATE "Inventory" SET "currentStock"=${current},"reservedStock"=${reserved},"availableStock"=${available},"stockStatus"=${status},"lastStockUpdatedAt"=CURRENT_TIMESTAMP,"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${inv.id}`;
    await tx.product.update({where:{id:productId},data:{inventory:current}});
    for (const row of rows) await tx.$executeRaw`UPDATE "StockReservation" SET "status"=${action==='SOLD'?'CONVERTED':action},"updatedAt"=CURRENT_TIMESTAMP WHERE "id"=${row.id}`;
    let previous=action==='SOLD'?inv.currentStock:inv.reservedStock;
    for(const orderId of [...new Set(rows.map(r=>r.orderId))].sort()) {
      const quantity=rows.filter(r=>r.orderId===orderId).reduce((sum,r)=>sum+r.quantity,0),next=previous-quantity,movementId=randomUUID();
      await tx.$executeRaw`INSERT INTO "StockMovement" ("id","productId","vendorId","warehouseId","variantId","reasonCode","type","quantity","oldStock","newStock","reason","orderId","createdAt") VALUES (${movementId},${productId},${inv.vendorId},${inv.warehouseId??null},${inv.variantId??null},${action==='SOLD'?'ORDER_CONVERSION':'ORDER_RELEASE'},${action==='SOLD'?'ORDER_PLACED':'RESERVATION_RELEASED'},${quantity},${previous},${next},${'Payment '+action.toLowerCase()},${orderId},CURRENT_TIMESTAMP)`;
      if(action==='SOLD')await recordStockSale(tx,orderId,items.filter(i=>i.orderId===orderId&&i.productId===productId),movementId);
      previous=next;
    }
  }
  return true;
}
