import fs from 'node:fs';
import { createRequire } from 'node:module';
import { afterAll, expect, it, vi } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { NextRequest } from 'next/server';

const context = vi.hoisted(() => ({ client: undefined as unknown }));
vi.mock('@/lib/prisma', () => ({ get prisma() { return context.client; } }));
vi.mock('@/lib/session-cookies', () => ({
  getAuthSession: async () => ({ userId: 'pg-catalog-user', role: 'VENDOR' }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'synthetic' }) }) }));
vi.mock('@/lib/auth', () => ({ verifyToken: () => ({ userId: 'pg-catalog-user' }) }));

const url = 'postgresql://fixture_admin@127.0.0.1:55479/catalog_get_verify';
const enabled = process.env.VENDOR_CATALOG_PG_TEST === '1' && process.env.DATABASE_URL === url;
let writer: import('@prisma/client').PrismaClient | undefined;
let reader: import('@prisma/client').PrismaClient | undefined;
afterAll(async () => { await Promise.all([writer?.$disconnect(), reader?.$disconnect()]); });

it.skipIf(!enabled)('keeps legacy catalog GETs read-only and verifies the explicit PostgreSQL barcode migration', async () => {
  const clientEntry = process.env.VENDOR_CATALOG_PG_CLIENT;
  if (!clientEntry) throw new Error('Disposable PostgreSQL Prisma client path required.');
  const { PrismaClient } = createRequire(import.meta.url)(clientEntry) as typeof import('@prisma/client');
  const write = writer = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const read = reader = new PrismaClient({
    adapter: new PrismaPg({ connectionString: url, options: '-c default_transaction_read_only=on' }),
  });
  context.client = write;
  const { POST: submit } = await import('@/app/api/products/create/route');
  const { GET: reopen } = await import('@/app/api/vendor/products/route');
  const { GET: catalog } = await import('@/app/api/products/route');
  await write.user.create({ data: { id:'pg-catalog-user', email:'fixture@example.invalid',
    name:'Fixture', password:'synthetic', role:'VENDOR', vendorProfile:{ create:{
      id:'pg-catalog-vendor', storeName:'Fixture shop', status:'APPROVED',
    } } } });
  await write.category.create({ data:{ id:'pg-category', name:'Fixture category', slug:'pg-fixture' } });
  await write.product.create({ data:{
    id:'pg-legacy-product', name:'Legacy fixture', sku:'PG-LEGACY', slug:'legacy-fixture',
    description:'Fixture', price:220, inventory:2, images:[], vendorId:'pg-catalog-vendor',
    categoryId:'pg-category', variants:{ create:{ id:'pg-legacy-variant', sku:'PG-LEGACY-VAR', stockQuantity:2 } },
  } });
  await write.$executeRaw`ALTER TABLE "ProductVariant" DROP COLUMN "barcode"`;
  const schema = () => write.$queryRaw`
    SELECT table_name, column_name, data_type, is_nullable, column_default
    FROM information_schema.columns WHERE table_schema = 'public'
    ORDER BY table_name, ordinal_position`;
  const before = await schema();
  const readState = await read.$queryRaw<Array<{ transaction_read_only: string }>>`SHOW transaction_read_only`;
  expect(readState[0].transaction_read_only).toBe('on');
  const view = (id: string) => reopen(new NextRequest('http://localhost/api/vendor/products?id=' + id));
  const search = (sku: string) => catalog(new NextRequest('http://localhost/api/products?includeOutOfStock=true&sku=' + sku));
  context.client = read;
  const legacy = await view('pg-legacy-product');
  expect(legacy.status).toBe(200);
  expect((await legacy.json()).products[0].variants[0]).toMatchObject({ sku:'PG-LEGACY-VAR', barcode:null });
  for (const sku of ['PG-LEGACY','PG-LEGACY-VAR']) {
    const found = await search(sku);
    expect(found.status).toBe(200);
    expect((await found.json()).products).toMatchObject([{ id:'pg-legacy-product' }]);
  }
  expect(await schema()).toEqual(before);

  const shampoo = { name:'Fixture shampoo 300 mL', sku:'PG-SHAMPOO', mrp:525,
    variants:[{sizeLabel:'300 mL',sku:'PG-SHAMPOO-VAR',barcode:'00101910103011',stockQuantity:7}] };
  const fashion = { name:'Fixture fashion', sku:'PG-FASHION', mrp:700,
    variants:[{sizeLabel:'S',color:'Black',sku:'PG-FASHION-S',stockQuantity:4},
      {sizeLabel:'XL',color:'Blue',sku:'PG-FASHION-XL',stockQuantity:6}] };
  const send = (fixture: typeof shampoo | typeof fashion) => submit(new Request('http://localhost/api/products/create',{
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({ ...fixture, vendorPrice:200, platformCommissionPercent:10,
      inventory:1, description:'Fixture only', categoryId:'pg-category', images:['/fixture.png'] }),
  }));
  context.client = write;
  const denied = await send(shampoo);
  expect(denied.status).toBe(503);
  expect((await denied.json()).code).toBe('CATALOG_MIGRATION_REQUIRED');
  expect(await write.product.count()).toBe(1);
  expect(await schema()).toEqual(before);
  const migration = fs.readFileSync(new URL('../../prisma/migrations/20261104000100_product_variant_barcode/migration.sql', import.meta.url),'utf8');
  await write.$executeRawUnsafe(migration.trim());
  for (const fixture of [shampoo,fashion]) {
    context.client = write;
    const response = await send(fixture);
    expect(response.status, await response.clone().text()).toBe(201);
    const product = await response.json();
    context.client = read;
    const reopened = await view(product.id);
    expect(reopened.status).toBe(200);
    const [saved] = (await reopened.json()).products;
    expect(saved).toMatchObject({sku:fixture.sku, vendorPrice:200, mrp:fixture.mrp,
      inventory:fixture.variants.reduce((sum,row)=>sum+row.stockQuantity,0)});
    for (const row of fixture.variants) {
      expect(saved.variants.find((v:{ sku:string })=>v.sku===row.sku)).toMatchObject({
        ...row, barcode:'barcode' in row ? row.barcode : null, price:product.price, mrp:fixture.mrp,
      });
    }
    for (const sku of [fixture.sku,...fixture.variants.map(row=>row.sku)]) {
      const found = await search(sku);
      expect(found.status).toBe(200);
      expect((await found.json()).products).toMatchObject([{id:product.id,sku:fixture.sku}]);
    }
  }
  const barcodeSearch = await search(shampoo.variants[0].barcode);
  expect(barcodeSearch.status).toBe(200);
  expect((await barcodeSearch.json()).products).toEqual([]);
  expect((await (await view('pg-legacy-product')).json()).products[0].variants[0].barcode).toBeNull();
}, 60000);
