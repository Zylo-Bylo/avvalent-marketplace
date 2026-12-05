import dotenv from 'dotenv';import {PrismaClient} from '@prisma/client';import {PrismaBetterSqlite3} from '@prisma/adapter-better-sqlite3';import {PrismaPg} from '@prisma/adapter-pg';
import {quotePreviewRequested,readQuotePreviewConfig} from './quote-preview-policy';import {createQuotePool} from './quote-preview-db';
// Preview credentials must come only from its admitted process configuration.
if(!quotePreviewRequested())dotenv.config({path:'.env.local'});
declare global{var prisma:PrismaClient|undefined;var quotePreviewPrisma:PrismaClient|undefined;var quotePreviewDatabaseValue:string|undefined;}
const preview=quotePreviewRequested();
function createPrismaClient(){if(preview){const c=readQuotePreviewConfig()!;return new PrismaClient({adapter:new PrismaPg(createQuotePool(c),{disposeExternalPool:true})});}
 const url=process.env.DATABASE_URL??'file:./dev.db';if(url.startsWith('postgresql://')||url.startsWith('postgres://'))return new PrismaClient({adapter:new PrismaPg({connectionString:url})});return new PrismaClient({adapter:new PrismaBetterSqlite3({url})});}
if(preview&&global.quotePreviewPrisma&&global.quotePreviewDatabaseValue!==process.env.DATABASE_URL)throw new Error('QUOTE_PREVIEW_DATABASE_CONFIG_CHANGED');
export const prisma=preview?(global.quotePreviewPrisma??createPrismaClient()):(global.prisma??createPrismaClient());
// All Preview route bundles share exactly one client/pool and its verified TLS lease.
if(preview){global.quotePreviewPrisma=prisma;global.quotePreviewDatabaseValue=process.env.DATABASE_URL;}else if(process.env.NODE_ENV!=='production')global.prisma=prisma;
