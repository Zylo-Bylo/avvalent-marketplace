import {afterEach,expect,it,vi} from 'vitest';
import {createRequire} from 'node:module';
interface LocalDatabase { exec(sql:string):unknown; prepare(sql:string):{all(...values:string[]):Record<string,unknown>[];get(...values:string[]):Record<string,unknown>|undefined};close():void }
const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite') as {DatabaseSync:new(path:string)=>LocalDatabase};
const m=vi.hoisted(()=>({raw:vi.fn()}));
vi.mock('@/lib/prisma',()=>({isPostgres:false,prisma:{$queryRaw:m.raw}}));
import {getOrderTrustSnapshots} from '@/lib/trust-read-batch';
let db:LocalDatabase|undefined;
afterEach(()=>{db?.close();db=undefined;vi.resetAllMocks();});
it('executes the SQLite dialect in query-only mode without schema/data changes or OTP disclosure',async()=>{
 db=new DatabaseSync(':memory:');db.exec(`CREATE TABLE order_verification(id TEXT,orderId TEXT);CREATE TABLE dispatch_images(id TEXT,orderId TEXT,createdAt TEXT);CREATE TABLE delivery_otp(id TEXT,orderId TEXT,verified INTEGER,attempts INTEGER,verifiedAt TEXT,createdAt TEXT,expiresAt TEXT,resendAvailableAt TEXT,otp TEXT,otpHash TEXT);CREATE TABLE open_box_verification(id TEXT,orderId TEXT);CREATE TABLE return_requests(id TEXT,orderId TEXT);CREATE TABLE return_evidence(id TEXT,returnRequestId TEXT,createdAt TEXT);CREATE TABLE risk_assessment(id TEXT,returnRequestId TEXT);INSERT INTO delivery_otp(id,orderId,verified,attempts,otp,otpHash)VALUES('otp-a','order-a',0,2,'SYNTHETIC_PRIVATE_OTP','SYNTHETIC_PRIVATE_HASH');INSERT INTO return_requests VALUES('return-a','order-a');INSERT INTO return_evidence VALUES('e-a','return-a','2026-01-01');INSERT INTO risk_assessment VALUES('risk-a','return-a');`);
 const before=db.prepare('SELECT schema_version FROM pragma_schema_version').get();db.exec('PRAGMA query_only=ON');m.raw.mockImplementation((parts:TemplateStringsArray,...values:string[])=>Promise.resolve(db!.prepare(parts.join('?')).all(...values)));
 const values=await getOrderTrustSnapshots(['order-a','order-b']);expect(m.raw).toHaveBeenCalledTimes(7);expect(values.get('order-a')?.returnEvidence[0].id).toBe('e-a');expect(values.get('order-a')?.riskAssessment?.id).toBe('risk-a');expect(values.get('order-b')?.returnEvidence).toEqual([]);expect(JSON.stringify([...values])).not.toContain('SYNTHETIC_PRIVATE');expect(db.prepare('SELECT schema_version FROM pragma_schema_version').get()).toEqual(before);expect(db.prepare('SELECT otp,otpHash FROM delivery_otp').get()).toMatchObject({otp:'SYNTHETIC_PRIVATE_OTP',otpHash:'SYNTHETIC_PRIVATE_HASH'});
});
