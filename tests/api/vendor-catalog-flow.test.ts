import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/session-cookies', () => ({ getAuthSession: async () => ({ userId: 'catalog-test-user', role: 'VENDOR' }) }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => ({ value: 'synthetic' }) }) }));
vi.mock('@/lib/auth', () => ({ verifyToken: () => ({ userId: 'catalog-test-user' }) }));

const url = process.env.DATABASE_URL;
const isolated = process.env.VENDOR_CATALOG_TEST === '1' && url?.startsWith('file:') && url.endsWith('/vendor-flow-test.db');
describe.skipIf(!isolated)('vendor catalog SQLite round trip', () => {
  let prisma: typeof import('@/lib/prisma').prisma;
  let save: typeof import('@/app/api/products/create/route').POST;
  let reopen: typeof import('@/app/api/vendor/products/route').GET;
  let listing: typeof import('@/app/api/products/route').GET;
  beforeAll(async () => {
    ({ prisma } = await import('@/lib/prisma'));
    ({ POST: save } = await import('@/app/api/products/create/route'));
    ({ GET: reopen } = await import('@/app/api/vendor/products/route'));
    ({ GET: listing } = await import('@/app/api/products/route'));
    await prisma.user.upsert({ where:{id:'catalog-test-user'}, update:{},
      create:{id:'catalog-test-user',name:'Fixture Vendor',email:'catalog-test@example.invalid',password:'synthetic',role:'VENDOR'} });
    await prisma.vendor.upsert({where:{id:'catalog-test-vendor'},update:{},
      create:{id:'catalog-test-vendor',userId:'catalog-test-user',storeName:'Fixture Pack and Fashion',status:'APPROVED'} });
    await prisma.category.upsert({where:{id:'catalog-test-category'},update:{},
      create:{id:'catalog-test-category',name:'Fixture category',slug:'catalog-test'} });
    await prisma.product.deleteMany({where:{vendorId:'catalog-test-vendor'}});
  });
  afterAll(async () => { await prisma?.$disconnect(); });
  const request = (method:string, payload:unknown) => new Request('http://localhost/api/products/create', {
    method, body:JSON.stringify(payload), headers:{'Content-Type':'application/json'},
  });
  const fetchProduct = async (id:string) => {
    const response = await reopen(new NextRequest('http://localhost/api/vendor/products?id=' + id));
    expect(response.status).toBe(200);
    return (await response.json()).products[0];
  };
  async function search(query:string) {
    const response = await listing(new NextRequest('http://localhost/api/products?includeOutOfStock=true&' + query));
    expect(response.status).toBe(200);
    return (await response.json()).products;
  }
  const cases = [
    {name:'Heale No. 05 local shampoo fixture', sku:'TEST-SHAMPOO-300', mrp:525,
      variants:[{sizeLabel:'300 mL',sku:'TEST-SHAMPOO-300',barcode:'101910103011',stockQuantity:7}]},
    {name:'Local fashion fixture', sku:'TEST-FASHION', mrp:700,
      variants:[{sizeLabel:'S',color:'Black',sku:'TEST-FASHION-S',barcode:'000001',stockQuantity:4},
        {sizeLabel:'XL',color:'Blue',sku:'TEST-FASHION-XL',barcode:'000002',stockQuantity:6,price:320,mrp:650}]},
  ];
  it.each(cases)('creates, edits, reopens and searches $name', async (fixture) => {
    const payload = {...fixture, vendorPrice:200, platformCommissionPercent:10,
      description:'Test fixture only', categoryId:'catalog-test-category', inventory:1, images:['/fixture.png']};
    const response = await save(request('POST',payload));
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(201);
    const saved = await response.json();
    const original = await fetchProduct(saved.id);
    expect(original.sku).toBe(fixture.sku);
    expect(original.mrp).toBe(fixture.mrp);
    const rows = fixture.variants.map(row => {
      const stored = original.variants.find((variant:{sku:string})=>variant.sku===row.sku);
      expect(stored).toMatchObject({ barcode:row.barcode, stockQuantity:row.stockQuantity, price:('price' in row ? row.price : saved.price) });
      return {...row,id:stored.id,stockQuantity:row.stockQuantity+1};
    });
    const changed = await save(request('PATCH',{...payload,productId:saved.id, vendorPrice:210, variants:rows}));
    expect(changed.status, JSON.stringify(await changed.clone().json())).toBe(200);
    const edited = await fetchProduct(saved.id);
    expect(edited.sku).toBe(fixture.sku);
    expect(edited.inventory).toBe(rows.reduce((sum,row)=>sum+row.stockQuantity,0));
    for (const row of rows) expect(edited.variants.find((v:{id:string})=>v.id===row.id))
      .toMatchObject({sku:row.sku,barcode:row.barcode,stockQuantity:row.stockQuantity,price:('price' in row ? row.price : edited.price)});
    expect(await search('sku='+fixture.sku)).toEqual([expect.objectContaining({id:saved.id,sku:fixture.sku})]);
    expect(await search('sku='+rows.at(-1)!.sku)).toEqual([expect.objectContaining({id:saved.id})]);
    expect(await search('sku='+rows[0].barcode)).toEqual([]);
    expect(await search('search='+encodeURIComponent(fixture.name))).toEqual([expect.objectContaining({id:saved.id})]);
    expect(await search('search=Fixture%20Pack%20and%20Fashion')).toContainEqual(expect.objectContaining({id:saved.id}));
  });
});
