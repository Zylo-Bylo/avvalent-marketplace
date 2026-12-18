import {observeReleasePool,productionReleaseReview,releaseReviewAuthorized,attestProductionReleaseRole} from './production-release-review';
import type { Prisma } from '@prisma/client';
import { attestationAuthorized, catalogAcceptanceOperation, isGuardedPreview, runtimeBinding } from './preview-policy';
import { acceptanceDatabaseMatches } from './acceptance-target';
import { assertPreviewDataAccess } from './preview-request';
import { disabledBuildDatabase, guardPreviewPrisma } from './preview-prisma';
import { acceptancePostgresOptions } from './preview-postgres';
import { createPreviewRuntimePool } from './preview-runtime-db';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { attachDatabasePool } from '@vercel/functions';
import { getPostgresPoolConfig } from '@/lib/database-pool-config';

import { quotePreviewRequested, readQuotePreviewConfig } from './quote-preview-policy';
import { createQuotePool } from './quote-preview-db';
const preview = quotePreviewRequested();
if (!preview && process.env.ZYLO_PREVIEW_BUILD !== '1' && !isGuardedPreview(process.env)) dotenv.config({ path: '.env.local' });

const DEFAULT_SQLITE_URL = 'file:./dev.db';

const databaseUrl = process.env.DATABASE_URL ?? DEFAULT_SQLITE_URL;

declare global {
  var prisma: PrismaClient | undefined;
  var prismaPgPool: Pool | undefined;
  var quotePreviewPrisma: PrismaClient | undefined;
  var quotePreviewDatabaseValue: string | undefined;
}

export const isPostgres =
  databaseUrl.startsWith('postgresql://') || databaseUrl.startsWith('postgres://');

function getOrCreatePostgresClient() {
  if (global.prisma && global.prismaPgPool) {
    observeReleasePool(global.prismaPgPool);
    return global.prisma;
  }

  const pool =
    global.prismaPgPool ??
    new Pool({
      connectionString: databaseUrl,
      ...getPostgresPoolConfig(),
    });
  // Fluid Compute can suspend the worker before pg's idle timer runs. Register
  // the one shared pool so idle clients close before suspension. Borrowed
  // transaction clients remain owned by pg/Prisma until they are released.
  if (process.env.VERCEL === '1' && !global.prismaPgPool) attachDatabasePool(pool);
  observeReleasePool(pool);
  const client = new PrismaClient({
    adapter: new PrismaPg(pool),
  });

  global.prismaPgPool = pool;
  global.prisma = client;

  return client;
}

function getOrCreateSqliteClient() {
  if (global.prisma) {
    return global.prisma;
  }

  const client = new PrismaClient({
    adapter: new PrismaBetterSqlite3({
      url: databaseUrl,
    }),
  });

  global.prisma = client;

  return client;
}

function getQuotePreviewClient() {
  const config = readQuotePreviewConfig()!;
  if(global.quotePreviewPrisma && global.quotePreviewDatabaseValue !== process.env.DATABASE_URL) throw new Error('QUOTE_PREVIEW_DATABASE_CONFIG_CHANGED');
  if(!global.quotePreviewPrisma) {global.quotePreviewPrisma = new PrismaClient({adapter:new PrismaPg(createQuotePool(config),{disposeExternalPool:true})});global.quotePreviewDatabaseValue=process.env.DATABASE_URL;}
  return global.quotePreviewPrisma;
}
let catalogClient: PrismaClient | undefined;
// The inspector shares the base client/pool used by the guarded app. It exposes
// only a fixed read-only metadata transaction, never an arbitrary query callback.
let previewRoleClient: { client: PrismaClient; fingerprint: string } | undefined;
function createPrismaClient(binding?: ReturnType<typeof runtimeBinding>) {
  if (isPostgres) {
    return new PrismaClient({
      adapter: new PrismaPg(
        binding?.catalogAcceptanceSchema ? acceptancePostgresOptions(databaseUrl,binding.identity.database.host,process.env.ZYLO_ACCEPTANCE_DB_CA_PEM!) :
          binding ? createPreviewRuntimePool(databaseUrl, binding.fingerprint) : { connectionString: databaseUrl },
        binding?.catalogAcceptanceSchema ? { schema: binding.catalogAcceptanceSchema } : binding ? { disposeExternalPool: true } : undefined,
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
  const client = createPrismaClient(binding);
  if (binding.catalogAcceptanceSchema) catalogClient = client;
  if (binding.verdict === 'STAGING_MATCH') previewRoleClient = { client, fingerprint: binding.fingerprint };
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

export async function inspectPreviewRuntimeRole(authorization: string | null, hostname: string) {
  const binding = runtimeBinding(process.env);
  if (binding.verdict !== 'STAGING_MATCH' || hostname !== binding.hostname ||
    !attestationAuthorized(authorization, process.env) || !previewRoleClient ||
    previewRoleClient.fingerprint !== binding.fingerprint || process.env.DATABASE_URL !== databaseUrl) {
    throw new Error('PREVIEW_RUNTIME_ROLE_REVIEWER_REQUIRED');
  }
  const { attestPreviewRuntimeRole } = await import('./preview-runtime-role');
  return previewRoleClient.client.$transaction(tx => attestPreviewRuntimeRole(tx,
    { role: binding.identity.database.username.split('.')[0], database: binding.identity.database.database }, binding.fingerprint),
  { maxWait: 3000, timeout: 10000 });
}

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
export const prisma = process.env.ZYLO_PREVIEW_BUILD === '1' ? disabledBuildDatabase() : preview ? getQuotePreviewClient() : isGuardedPreview(process.env) ? createPreviewClient() : isPostgres ? getOrCreatePostgresClient() : getOrCreateSqliteClient();

export async function inspectProductionReleaseRole(authorization:string|null,hostname:string){
 if(!releaseReviewAuthorized(authorization,hostname)||!productionReleaseReview()||process.env.DATABASE_URL!==databaseUrl||isGuardedPreview(process.env)||preview)throw Error('PRODUCTION_RELEASE_REVIEWER_REQUIRED');
 const base=getOrCreatePostgresClient(),pool=global.prismaPgPool;if(!pool)throw Error('PRODUCTION_RELEASE_POOL_REQUIRED');
 return base.$transaction(tx=>attestProductionReleaseRole(tx,pool),{maxWait:3000,timeout:15000});
}
