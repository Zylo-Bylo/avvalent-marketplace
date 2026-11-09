import dotenv from 'dotenv';
import { PrismaClient, type Prisma } from '@prisma/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaPg } from '@prisma/adapter-pg';
import { CATALOG_ACCEPTANCE_ROLE, CATALOG_ACCEPTANCE_SCHEMA, catalogAcceptanceOperation, isGuardedPreview, runtimeBinding } from './preview-policy';
import { assertPreviewDataAccess } from './preview-request';
import { disabledBuildDatabase, guardPreviewPrisma } from './preview-prisma';
import { previewPostgresOptions } from './preview-postgres';

if (process.env.ZYLO_PREVIEW_BUILD !== '1') dotenv.config({ path: '.env.local' });

const DEFAULT_SQLITE_URL = 'file:./dev.db';

const databaseUrl = process.env.DATABASE_URL ?? DEFAULT_SQLITE_URL;

declare global {
  var prisma: PrismaClient | undefined;
}

function createPrismaClient(catalogSchema?: string) {
  if (databaseUrl.startsWith('postgresql://') || databaseUrl.startsWith('postgres://')) {
    return new PrismaClient({
      adapter: new PrismaPg(
        isGuardedPreview(process.env) ? previewPostgresOptions(databaseUrl) : { connectionString: databaseUrl },
        catalogSchema ? { schema: catalogSchema } : undefined,
      ),
    });
  }

  return new PrismaClient({
    adapter: new PrismaBetterSqlite3({
      url: databaseUrl,
    }),
  });
}

let catalogClient: PrismaClient | undefined;

function createPreviewClient() {
  let binding: ReturnType<typeof runtimeBinding>;
  try { binding = runtimeBinding(process.env); }
  catch { return disabledBuildDatabase('PREVIEW_BINDING_UNVERIFIED'); }
  const client = createPrismaClient(binding.catalogAcceptanceSchema);
  if (binding.catalogAcceptanceSchema) catalogClient = client;
  return guardPreviewPrisma(client, assertPreviewDataAccess);
}

// Only the fixture handlers use this client; the normal Prisma export stays read-only.
export async function catalogAcceptanceTransaction<T>(request: Request, operation: 'image' | 'submit' | 'edit',
  action: (tx: Prisma.TransactionClient) => Promise<T>) {
  if (!catalogClient || catalogAcceptanceOperation(request, process.env) !== operation ||
      await assertPreviewDataAccess() !== 'read-only') throw new Error('CATALOG_ACCEPTANCE_DENIED');
  return catalogClient.$transaction(async tx => {
    const [identity] = await tx.$queryRaw<{ role: string; path: string[] }[]>`
      SELECT current_user::text AS role, current_schemas(false)::text[] AS path`;
    if (identity?.role !== CATALOG_ACCEPTANCE_ROLE || identity.path.length !== 1 || identity.path[0] !== CATALOG_ACCEPTANCE_SCHEMA) {
      throw new Error('CATALOG_ACCEPTANCE_DENIED');
    }
    return action(tx);
  }, { maxWait: 3000, timeout: 10000 });
}

export const prisma = process.env.ZYLO_PREVIEW_BUILD === '1'
  ? disabledBuildDatabase()
  : isGuardedPreview(process.env)
    ? createPreviewClient()
    : global.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== 'production' && !isGuardedPreview(process.env) && process.env.ZYLO_PREVIEW_BUILD !== '1') {
  global.prisma = prisma;
}
