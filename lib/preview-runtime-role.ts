import type { Prisma } from '@prisma/client';
import { previewRuntimeTLS } from './preview-runtime-db';

/** Metadata only, called inside the application's shared Prisma transaction. */
export async function attestPreviewRuntimeRole(tx: Prisma.TransactionClient,
  expected: { role: string; database: string }, fingerprint: string) {
  await tx.$executeRaw`SET TRANSACTION READ ONLY`;
  const start = previewRuntimeTLS(fingerprint);
  const [identity] = await tx.$queryRaw<Array<{ session_user: string; current_user: string;
    database: string; read_only: string; version: string; pid: number }>>`
    SELECT session_user::text AS session_user, current_user::text AS current_user,
      current_database()::text AS database, current_setting('transaction_read_only') AS read_only,
      current_setting('server_version') AS version, pg_backend_pid() AS pid
  `;
  const [role] = await tx.$queryRaw<Array<{ rolname: string; rolsuper: boolean;
    rolbypassrls: boolean; rolinherit: boolean; rolcreaterole: boolean; rolcreatedb: boolean;
    schema_create: boolean }>>`
    SELECT rolname::text AS rolname, rolsuper, rolbypassrls, rolinherit, rolcreaterole, rolcreatedb,
      has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create
    FROM pg_roles WHERE rolname = current_user
  `;
  const memberships = await tx.$queryRaw<Array<{ rolname: string; inherited_usage: boolean }>>`
    SELECT r.rolname::text AS rolname, pg_has_role(s.oid,r.oid,'USAGE') AS inherited_usage
    FROM pg_roles r CROSS JOIN pg_roles s
    WHERE s.rolname=session_user AND s.oid<>r.oid AND pg_has_role(s.oid,r.oid,'MEMBER')
    ORDER BY r.rolname
  `;
  const access = await tx.$queryRaw<Array<{ table_name: string; present: boolean; rls: boolean | null;
    owner_role: string | null; can_select: boolean; can_insert: boolean; can_update: boolean;
    can_delete: boolean; anon_select: boolean; authenticated_select: boolean }>>`
    SELECT x.name AS table_name, c.oid IS NOT NULL AS present, c.relrowsecurity AS rls,
      pg_get_userbyid(c.relowner)::text AS owner_role,
      COALESCE(has_any_column_privilege(current_user,c.oid,'SELECT'),false) AS can_select,
      COALESCE(has_any_column_privilege(current_user,c.oid,'INSERT'),false) AS can_insert,
      COALESCE(has_any_column_privilege(current_user,c.oid,'UPDATE'),false) AS can_update,
      COALESCE(has_table_privilege(current_user,c.oid,'DELETE'),false) AS can_delete,
      COALESCE(has_any_column_privilege(a.oid,c.oid,'SELECT'),false) AS anon_select,
      COALESCE(has_any_column_privilege(u.oid,c.oid,'SELECT'),false) AS authenticated_select
    FROM (VALUES ('PaymentAttempt'),('PaymentOrderBinding'),('PaymentEvent'),
      ('PaymentReconciliation'),('PaymentUnmatchedEvent'),('StockSaleEvidence'),
      ('StockRestoreEvidence'),('StockRestorationReconciliation'),('ReturnReceipt'),
      ('ReturnReceiptItem'),('ReturnStockDisposition'),('ReturnRefundOperation'),
      ('ExchangeRequest'),('ExchangeEvent')) x(name)
    LEFT JOIN pg_class c ON c.oid=to_regclass(format('public.%I',x.name))
    LEFT JOIN pg_roles a ON a.rolname='anon'
    LEFT JOIN pg_roles u ON u.rolname='authenticated'
    ORDER BY x.name
  `;
  const [end] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
  const finish = previewRuntimeTLS(fingerprint);
  if (!identity || !role || identity.read_only !== 'on' ||
    end?.pid !== identity.pid || start.lease !== finish.lease) {
    throw new Error('PREVIEW_RUNTIME_ROLE_UNVERIFIED');
  }
  const identityMatch = identity.database === expected.database && identity.session_user === expected.role &&
    identity.current_user === expected.role && role.rolname === expected.role;
  return { scope: 'EFFECTIVE_ROLE_EVIDENCE_NOT_PERMISSION_ACCEPTANCE',
    identityMatch,
    identity: { session_user: identity.session_user, current_user: identity.current_user,
      database: identity.database, read_only: identity.read_only, server_version: identity.version },
    role, memberships, access, tls: { authorized: true, protocol: start.protocol },
    elevatedRoleReviewRequired: role.rolsuper || role.rolbypassrls || role.schema_create ||
      role.rolcreaterole || role.rolcreatedb || memberships.length > 0 };
}
