import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaPg } from '@prisma/adapter-pg';
import { isGuardedPreview, runtimeBinding } from './preview-policy';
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

function createPreviewClient() {
  let binding: ReturnType<typeof runtimeBinding>;
  try { binding = runtimeBinding(process.env); }
  catch { return disabledBuildDatabase('PREVIEW_BINDING_UNVERIFIED'); }
  return guardPreviewPrisma(createPrismaClient(binding.catalogAcceptanceSchema), assertPreviewDataAccess);
}

export const prisma = process.env.ZYLO_PREVIEW_BUILD === '1'
  ? disabledBuildDatabase()
  : isGuardedPreview(process.env)
    ? createPreviewClient()
    : global.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== 'production' && !isGuardedPreview(process.env) && process.env.ZYLO_PREVIEW_BUILD !== '1') {
  global.prisma = prisma;
}
