import {createRequire} from 'node:module';
import fs from 'node:fs';
import {beforeAll,afterAll,it,expect,describe} from 'vitest';
import {quoteCommercialOrder,quoteAfterSale,readCommercialSnapshot,type CommercialPolicy} from '@/lib/commercial-policy';
const require=createRequire(import.meta.url);
const {Client}=require('pg');
// Opt-in only, fixed loopback disposable target. Never use DATABASE_URL/PG*.
describe.skipIf(process.env.COMMERCIAL_LOCAL_PG_TEST!=='1')('PostgreSQL commercial snapshot persistence',()=>{
 const c=new Client({host:'127.0.0.1',port:55496,database:'commercial_accept_20261116',user:'commercial_fixture_admin',password:'synthetic-unused-local',ssl:false,connectionTimeoutMillis:5000,options:'-c statement_timeout=10000'});
 const p:CommercialPolicy={version:'synthetic-v1',effectiveAt:'2026-01-01T00:00:00Z',vendorId:'v',productId:'p',customerPrice:370,vendorBaseGstInclusive:160,packaging:8,commission:16,commissionGstPercent:null,freeDeliveryThreshold:1000,paidForwardDelivery:60,reversePickup:60,replacementDelivery:60};
 beforeAll(async()=>{await c.connect();const identity=(await c.query('SELECT current_database() db,inet_server_addr() host')).rows[0];expect(identity).toEqual({db:'commercial_accept_20261116',host:'127.0.0.1'});await c.query('CREATE TABLE "Order" (id TEXT PRIMARY KEY,"totalAmount" DOUBLE PRECISION NOT NULL); INSERT INTO "Order" VALUES (\'legacy-control\',123)');});
 afterAll(async()=>{await c.end();});
 it('applies only the reviewed additive JSONB migration; preserves legacy row',async()=>{
  await c.query(fs.readFileSync(new URL('../../prisma/manual/commercial-order-snapshot.postgresql.sql',import.meta.url),'utf8'));
  expect((await c.query('SELECT * FROM "Order" WHERE id=$1',['legacy-control'])).rows[0]).toEqual({id:'legacy-control',totalAmount:123,commercialSnapshot:null});
  expect((await c.query("SELECT data_type,is_nullable FROM information_schema.columns WHERE table_name='Order' AND column_name='commercialSnapshot'")).rows[0]).toEqual({data_type:'jsonb',is_nullable:'YES'});
 });
 it('saves/reopens 7-unit order; later policy edits do not change exchange or settlement amounts',async()=>{
  const saved=quoteCommercialOrder('v',[{productId:'p',variantId:null,quantity:7,policy:p}]);
  await c.query('INSERT INTO "Order" VALUES ($1,$2,$3::jsonb)',['synthetic-order',saved.total,JSON.stringify(saved)]);
  p.customerPrice=390;p.reversePickup=99;
  const row=(await c.query('SELECT * FROM "Order" WHERE id=$1',['synthetic-order'])).rows[0];
  const restored=readCommercialSnapshot(row.commercialSnapshot);expect(row.totalAmount).toBe(2590);expect(restored.vendorProductAndPacking).toBe(1176);
  expect(quoteAfterSale(restored,{kind:'EXCHANGE',fault:'CUSTOMER_CHOICE',quantities:[1]}).customerCourierCharge).toBe(120);
  expect(quoteAfterSale(restored,{kind:'RETURN',fault:'CUSTOMER_CHOICE',quantities:[2]}).marketplaceFeeReversal).toBe(32);
 });
 it('cleans only captured test ID; unrelated legacy row remains exact',async()=>{
  expect((await c.query('DELETE FROM "Order" WHERE id=$1 RETURNING id',['synthetic-order'])).rowCount).toBe(1);
  expect((await c.query('SELECT * FROM "Order" ORDER BY id')).rows).toEqual([{id:'legacy-control',totalAmount:123,commercialSnapshot:null}]);
 });
});
