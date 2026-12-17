import { isPostgres, prisma } from '@/lib/prisma';
import type { TrustSnapshot } from '@/lib/trust';

type Row = Record<string, unknown>;
function grouped(rows: Row[], key: string) {
  const result = new Map<string, Row[]>();
  for (const row of rows) {
    const value = row[key];
    if (typeof value === 'string') result.set(value, [...(result.get(value) || []), row]);
  }
  return result;
}
const otpFields = ['id','orderId','verified','attempts','verifiedAt','createdAt','expiresAt','resendAvailableAt'] as const;

// Bounded reads for the entire page, rather than five/seven queued queries per order.
// Both dialects use static SQL and one bound JSON array; no SQL fragments or IDs are interpolated.
// Schema preparation remains an explicit migration concern.
export async function getOrderTrustSnapshots(orderIds: string[]): Promise<Map<string, TrustSnapshot>> {
  const ids = [...new Set(orderIds)];
  if (!ids.length) return new Map();
  const input = JSON.stringify(ids);
  const [verificationRows, dispatchRows, otpRows, openRows, returnRows] = await Promise.all([
    isPostgres
      ? prisma.$queryRaw<Row[]>`SELECT * FROM "order_verification" WHERE "orderId" IN (SELECT jsonb_array_elements_text(${input}::jsonb))`
      : prisma.$queryRaw<Row[]>`SELECT * FROM "order_verification" WHERE "orderId" IN (SELECT value FROM json_each(${input}))`,
    isPostgres
      ? prisma.$queryRaw<Row[]>`SELECT * FROM "dispatch_images" WHERE "orderId" IN (SELECT jsonb_array_elements_text(${input}::jsonb)) ORDER BY "createdAt" DESC`
      : prisma.$queryRaw<Row[]>`SELECT * FROM "dispatch_images" WHERE "orderId" IN (SELECT value FROM json_each(${input})) ORDER BY "createdAt" DESC`,
    isPostgres
      ? prisma.$queryRaw<Row[]>`SELECT "id","orderId","verified","attempts","verifiedAt","createdAt","expiresAt","resendAvailableAt" FROM "delivery_otp" WHERE "orderId" IN (SELECT jsonb_array_elements_text(${input}::jsonb))`
      : prisma.$queryRaw<Row[]>`SELECT "id","orderId","verified","attempts","verifiedAt","createdAt","expiresAt","resendAvailableAt" FROM "delivery_otp" WHERE "orderId" IN (SELECT value FROM json_each(${input}))`,
    isPostgres
      ? prisma.$queryRaw<Row[]>`SELECT * FROM "open_box_verification" WHERE "orderId" IN (SELECT jsonb_array_elements_text(${input}::jsonb))`
      : prisma.$queryRaw<Row[]>`SELECT * FROM "open_box_verification" WHERE "orderId" IN (SELECT value FROM json_each(${input}))`,
    isPostgres
      ? prisma.$queryRaw<Row[]>`SELECT * FROM "return_requests" WHERE "orderId" IN (SELECT jsonb_array_elements_text(${input}::jsonb))`
      : prisma.$queryRaw<Row[]>`SELECT * FROM "return_requests" WHERE "orderId" IN (SELECT value FROM json_each(${input}))`,
  ]);
  const returns = grouped(returnRows, 'orderId');
  const returnIds = ids.map(id => returns.get(id)?.[0]?.id).filter((id): id is string => typeof id === 'string');
  const returnInput = JSON.stringify([...new Set(returnIds)]);
  const [evidenceRows, riskRows]: Row[][] = returnIds.length ? await Promise.all([
    isPostgres
      ? prisma.$queryRaw<Row[]>`SELECT * FROM "return_evidence" WHERE "returnRequestId" IN (SELECT jsonb_array_elements_text(${returnInput}::jsonb)) ORDER BY "createdAt" DESC`
      : prisma.$queryRaw<Row[]>`SELECT * FROM "return_evidence" WHERE "returnRequestId" IN (SELECT value FROM json_each(${returnInput})) ORDER BY "createdAt" DESC`,
    isPostgres
      ? prisma.$queryRaw<Row[]>`SELECT * FROM "risk_assessment" WHERE "returnRequestId" IN (SELECT jsonb_array_elements_text(${returnInput}::jsonb))`
      : prisma.$queryRaw<Row[]>`SELECT * FROM "risk_assessment" WHERE "returnRequestId" IN (SELECT value FROM json_each(${returnInput}))`,
  ]) : [[], []];
  const verifications = grouped(verificationRows,'orderId'), dispatch = grouped(dispatchRows,'orderId');
  const otps = grouped(otpRows,'orderId'), open = grouped(openRows,'orderId');
  const evidence = grouped(evidenceRows,'returnRequestId'), risks = grouped(riskRows,'returnRequestId');
  return new Map(ids.map(id => {
    const request = returns.get(id)?.[0] || null, returnId = typeof request?.id === 'string' ? request.id : '';
    const otp = otps.get(id)?.[0];
    return [id, {
      verification: verifications.get(id)?.[0] || null,
      dispatchImages: dispatch.get(id) || [],
      deliveryOtp: otp ? Object.fromEntries(otpFields.map(field => [field, otp[field]])) : null,
      openBox: open.get(id)?.[0] || null,
      returnRequest: request,
      returnEvidence: evidence.get(returnId) || [],
      riskAssessment: risks.get(returnId)?.[0] || null,
    }];
  }));
}
