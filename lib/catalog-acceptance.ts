import type { Prisma } from '@prisma/client';
import { CATALOG_ACCEPTANCE_EMAIL, CATALOG_ACCEPTANCE_RUN, STAGING_REFERENCE, catalogAcceptanceOperation } from './preview-policy';

export const acceptanceSku = 'ZB-STG-AT-300-20261109-A';
export const acceptanceVariantSku = `${acceptanceSku}-PACK`;
export const acceptanceName = '[STAGING TEST ZB-AT-300-A] Synthetic Shampoo 300 mL';
export const acceptanceCategory = 'stg_demo_cat_beauty';
export const acceptanceSubcategory = 'stg_demo_sub_beauty_haircare';
export const acceptanceObject = `zylo-buylo-uploads/preview-catalog-test/${CATALOG_ACCEPTANCE_RUN}/synthetic.png`;
export const acceptanceImage = `https://${STAGING_REFERENCE}.supabase.co/storage/v1/object/public/${acceptanceObject}`;
export const acceptanceDenied = 'CATALOG_ACCEPTANCE_DENIED';

type Session = { userId: string; role: string | null };
type Operation = NonNullable<ReturnType<typeof catalogAcceptanceOperation>>;
type Capture = { productId: string; variantId: string; inventoryId: string };

export async function advanceAcceptance(tx: Prisma.TransactionClient, request: Request, operation: Operation,
  session: Session, from: number, to: number, ids?: { productId: string; variantId: string }) {
  if (catalogAcceptanceOperation(request, process.env) !== operation || session.role !== 'VENDOR') throw Error(acceptanceDenied);
  const user = await tx.user.findUnique({ where: { id: session.userId },
    select: { role: true, email: true, emailVerified: true, vendorProfile: { select: { id: true, status: true } } } });
  if (user?.role !== 'VENDOR' || user.email !== CATALOG_ACCEPTANCE_EMAIL || !user.emailVerified ||
      user.vendorProfile?.status !== 'APPROVED') throw Error(acceptanceDenied);
  // The UPDATE locks the one preprovisioned row. PostgreSQL rechecks phase after waiting on a concurrent writer.
  const changed = await tx.$executeRaw`UPDATE zylo_catalog_acceptance."AcceptanceRun" SET phase = ${to}
    WHERE run = ${CATALOG_ACCEPTANCE_RUN} AND "deploymentId" = ${process.env.VERCEL_DEPLOYMENT_ID}
      AND "userId" = ${session.userId} AND "vendorId" = ${user.vendorProfile.id}
      AND "expiresAt" > clock_timestamp() AND phase = ${from}
      AND (${ids?.productId ?? null}::text IS NULL OR ("productId" = ${ids?.productId ?? null} AND "variantId" = ${ids?.variantId ?? null}
        AND "inventoryId" = (SELECT id FROM zylo_catalog_acceptance."Inventory" WHERE "productId" = ${ids?.productId ?? null})))`;
  if (changed !== 1) throw Error(acceptanceDenied);
}

export async function captureAcceptance(tx: Prisma.TransactionClient, ids: Capture) {
  const changed = await tx.$executeRaw`UPDATE zylo_catalog_acceptance."AcceptanceRun"
    SET "productId" = ${ids.productId}, "variantId" = ${ids.variantId}, "inventoryId" = ${ids.inventoryId}
    WHERE run = ${CATALOG_ACCEPTANCE_RUN} AND "deploymentId" = ${process.env.VERCEL_DEPLOYMENT_ID}
      AND phase = 3 AND "productId" IS NULL`;
  if (changed !== 1) throw Error(acceptanceDenied);
}
