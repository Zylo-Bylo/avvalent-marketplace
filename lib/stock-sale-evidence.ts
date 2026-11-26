import {randomUUID} from 'node:crypto';
import type {Prisma} from '@prisma/client';

export type StockUnit = {productId:string;variantId:string|null;quantity:number};
export const stockUnitKey=(unit:Pick<StockUnit,'productId'|'variantId'>)=>JSON.stringify([unit.productId,unit.variantId]);

export function aggregateStockUnits(items:StockUnit[]) {
  const units=new Map<string,StockUnit>();
  for(const item of items) {
    if(!item.productId||(item.variantId!==null&&!item.variantId)||!Number.isSafeInteger(item.quantity)||item.quantity<=0)throw Error('INVALID_STOCK_UNIT');
    const key=stockUnitKey(item),quantity=(units.get(key)?.quantity??0)+item.quantity;
    if(!Number.isSafeInteger(quantity))throw Error('INVALID_STOCK_QUANTITY');
    units.set(key,{productId:item.productId,variantId:item.variantId,quantity});
  }
  return [...units.values()].sort((a,b)=>stockUnitKey(a).localeCompare(stockUnitKey(b)));
}

// Called only inside the same transaction as movement, inventory and variant sale.
// Never ON CONFLICT/backfill: legacy movements do not mint new proof on retry.
export async function recordStockSale(tx:Prisma.TransactionClient,orderId:string,items:StockUnit[],saleMovementId:string) {
  for(const unit of aggregateStockUnits(items)) {
    await tx.$executeRaw`INSERT INTO "StockSaleEvidence" ("id","orderId","productId","variantId","variantKey","quantity","saleMovementId") VALUES (${randomUUID()},${orderId},${unit.productId},${unit.variantId},${unit.variantId??''},${unit.quantity},${saleMovementId})`;
  }
}
