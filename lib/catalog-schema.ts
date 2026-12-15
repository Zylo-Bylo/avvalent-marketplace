import { NextResponse } from 'next/server';

export function isMissingCatalogSchema(error: unknown) {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  if (error.code === 'P2021' || error.code === 'P2022') return true;
  if (error.code !== 'P2010' || !('meta' in error)) return false;
  const meta = error.meta as {
    code?: string;
    message?: string;
    driverAdapterError?: { cause?: { kind?: string; originalCode?: string; originalMessage?: string } };
  } | undefined;
  const cause = meta?.driverAdapterError?.cause;
  const code = meta?.code ?? cause?.originalCode;
  return code === '42P01' || code === '42703' ||
    cause?.kind === 'ColumnNotFound' || cause?.kind === 'TableDoesNotExist' ||
    /no such (table|column)/i.test(meta?.message ?? cause?.originalMessage ?? '');
}

export function catalogMigrationRequired() {
  return NextResponse.json({
    code: 'CATALOG_MIGRATION_REQUIRED',
    error: 'Catalog schema is incomplete. Apply the approved catalog migrations, including the barcode migration, before retrying.',
  }, { status: 503 });
}
