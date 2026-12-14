import type {Prisma} from '@prisma/client';
import type {SavedReturnPayment} from './full-return-refund';

// Read-only committed payment evidence. No network/provider request or DDL.
export async function readFullReturnPayment(orderId:string,database?:Pick<Prisma.TransactionClient,'$queryRaw'>):Promise<SavedReturnPayment|null>{
  const prisma=database??(await import('./prisma')).prisma;
  const rows=await prisma.$queryRaw<SavedReturnPayment[]>`
    SELECT b."orderId",b."amount" AS "orderAmount",a."amount" AS "attemptAmount",
      COALESCE((SELECT SUM(other."amount") FROM "PaymentOrderBinding" other WHERE other."attemptId"=a."id"),0)::bigint AS "boundTotal",
      a."currency",a."status",a."provider",a."paymentId",a."providerOrderId"
    FROM "PaymentOrderBinding" b JOIN "PaymentAttempt" a ON a."id"=b."attemptId"
    WHERE b."orderId"=${orderId}
  `;
  return rows.length===1?rows[0]:null;
}
