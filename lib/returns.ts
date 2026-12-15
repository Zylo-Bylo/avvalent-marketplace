import {isMissingCatalogSchema} from './catalog-schema';
import { randomUUID } from 'crypto';
import { prisma } from '@/lib/prisma';

export const RETURN_STATUSES = [
  'PENDING',
  'REFUND_PENDING',
  'REJECTED',
  'REFUNDED',
] as const;

export type ReturnStatusValue = (typeof RETURN_STATUSES)[number];

export function isReturnStatus(value: unknown): value is ReturnStatusValue {
  return typeof value === 'string' && RETURN_STATUSES.includes(value as ReturnStatusValue);
}

// Compatibility name: read-only prerequisite check, never schema initialization.
export async function ensureReturnRefundTable() {await prisma.$queryRaw`SELECT "id" FROM "ReturnRefundRequest" LIMIT 0`;}

export function createReturnId() {
  return randomUUID();
}

export function returnFailure(error:unknown){
 const e=error as {code?:string;meta?:{code?:string};status?:number;message?:string;name?:string};
 const code=e?.meta?.code??e?.code;
 if(isMissingCatalogSchema(error))return {status:503,body:{error:'Return/refund schema migration required.',code:'RETURN_MIGRATION_REQUIRED'}};
 if(['42P01','42703','P2021','P2022'].includes(code??''))return {status:503,body:{error:'Return/refund schema migration required.',code:'RETURN_MIGRATION_REQUIRED'}};
 if(e?.status)return {status:e.status,body:{error:e.message}};
 if(e?.name==='MissingVendorAmountError')return {status:409,body:{error:e.message,code:'VENDOR_AMOUNT_MISSING'}};
 return {status:503,body:{error:'Refund outcome unavailable. Reload and retry the same return and reference; do not create another operation.',code:'REFUND_OUTCOME_UNAVAILABLE'}};
}
