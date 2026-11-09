import dotenv from 'dotenv';
import { PrismaClient, type Prisma } from '@prisma/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaPg } from '@prisma/adapter-pg';
import { catalogAcceptanceOperation, isGuardedPreview, runtimeBinding } from './preview-policy';
import { acceptanceDatabaseMatches } from './acceptance-target';
import { assertPreviewDataAccess } from './preview-request';
import { disabledBuildDatabase, guardPreviewPrisma } from './preview-prisma';
import { acceptancePostgresOptions, previewPostgresOptions } from './preview-postgres';

if (process.env.ZYLO_PREVIEW_BUILD !== '1' && !isGuardedPreview(process.env)) dotenv.config({ path: '.env.local' });

const DEFAULT_SQLITE_URL = 'file:./dev.db';

const databaseUrl = process.env.DATABASE_URL ?? DEFAULT_SQLITE_URL;

declare global {
  var prisma: PrismaClient | undefined;
}

function createPrismaClient(binding?: ReturnType<typeof runtimeBinding>) {
  if (databaseUrl.startsWith('postgresql://') || databaseUrl.startsWith('postgres://')) {
    return new PrismaClient({
      adapter: new PrismaPg(
        binding?.catalogAcceptanceSchema ? acceptancePostgresOptions(databaseUrl,binding.identity.database.host,process.env.ZYLO_ACCEPTANCE_DB_CA_PEM!) :
          binding ? previewPostgresOptions(databaseUrl) : { connectionString: databaseUrl },
        binding?.catalogAcceptanceSchema ? { schema: binding.catalogAcceptanceSchema } : undefined,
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
  const client = createPrismaClient(binding);
  if (binding.catalogAcceptanceSchema) catalogClient = client;
  let verified: Promise<boolean> | undefined;
  return guardPreviewPrisma(client, async () => {
    const access=await assertPreviewDataAccess();
    if (binding.catalogAcceptanceSchema) {
      verified ??= acceptanceDatabaseMatches(client).catch(error=>{verified=undefined;throw error;});
      if (!await verified) throw Error('CATALOG_ACCEPTANCE_DENIED');
    }
    return access;
  });
}

// Only the fixture handlers use this client; the normal Prisma export stays read-only.
export async function catalogAcceptanceTransaction<T>(request: Request, operation: 'image' | 'submit' | 'edit',
  action: (tx: Prisma.TransactionClient) => Promise<T>) {
  if (!catalogClient || catalogAcceptanceOperation(request, process.env) !== operation ||
      await assertPreviewDataAccess() !== 'read-only') throw new Error('CATALOG_ACCEPTANCE_DENIED');
  return catalogClient.$transaction(async tx => {
    if (!await acceptanceDatabaseMatches(tx)) {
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
