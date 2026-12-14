import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { getPostgresPoolConfig } from '@/lib/database-pool-config';

import { quotePreviewRequested, readQuotePreviewConfig } from './quote-preview-policy';
import { createQuotePool } from './quote-preview-db';
const preview = quotePreviewRequested();
if (!preview) dotenv.config({ path: '.env.local' });

const DEFAULT_SQLITE_URL = 'file:./dev.db';

const databaseUrl = process.env.DATABASE_URL ?? DEFAULT_SQLITE_URL;

declare global {
  var prisma: PrismaClient | undefined;
  var prismaPgPool: Pool | undefined;
  var quotePreviewPrisma: PrismaClient | undefined;
  var quotePreviewDatabaseValue: string | undefined;
}

const isPostgres =
  databaseUrl.startsWith('postgresql://') || databaseUrl.startsWith('postgres://');

function getOrCreatePostgresClient() {
  if (global.prisma && global.prismaPgPool) {
    return global.prisma;
  }

  const pool =
    global.prismaPgPool ??
    new Pool({
      connectionString: databaseUrl,
      ...getPostgresPoolConfig(),
    });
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
export const prisma = preview ? getQuotePreviewClient() : isPostgres ? getOrCreatePostgresClient() : getOrCreateSqliteClient();
