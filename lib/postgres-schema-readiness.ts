import { prisma } from '@/lib/prisma';

/** PostgreSQL runtime roles validate prerequisites; migrations own schema changes. */
export async function assertPostgresColumns(required: Record<string, readonly string[]>) {
  const rows = await prisma.$queryRaw<{ table_name: string; column_name: string }[]>`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public'
  `;
  const available = new Set(rows.map(row => `${row.table_name}.${row.column_name}`));
  const missing = Object.entries(required).flatMap(([table, columns]) =>
    columns.filter(column => !available.has(`${table}.${column}`)).map(column => `${table}.${column}`),
  );
  if (missing.length) {
    throw new Error(`MIGRATION_REQUIRED: ${missing.join(', ')}`);
  }
}
