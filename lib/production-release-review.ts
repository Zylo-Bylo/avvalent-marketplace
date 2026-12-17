import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import fs from 'node:fs';
import type {Pool} from 'pg';
import type {Prisma} from '@prisma/client';

const PROJECT='prj_KYyr0ldIdiNLThhyCVq1jDAQRfxY',TEAM='team_u65NXxpRF4RdmU2jgzLMTlnm';
const PRODUCTION='uvembydjrayvnrooyywl',STAGING='tltcnxuhrqweyxpxjdtd';
const CA_SHA256='1dcaafbf6fda7f21e34ff35825c1a1354408ea11e5839157e690af851c73453a';
type Environment=Record<string,string|undefined>;
type Review={project:string;team:string;sourceCommit:string;deployment:string;hostname:string;expiresAt:number;fingerprint:string};
type TLSProof={lease:string;authorized:boolean;protocol:string|null};
const proofs=new WeakMap<Pool,TLSProof>();
const observed=new WeakSet<Pool>();
function assert(value:unknown){if(!value)throw Error('PRODUCTION_RELEASE_BINDING_UNVERIFIED');}

export function releaseReviewAuthorized(authorization:string|null,hostname:string,env:Environment=process.env,now=Date.now()){
 if(env.ZYLO_RELEASE_REVIEW_MODE!=='1'||env.VERCEL_ENV!=='production'||env.VERCEL!=='1'||hostname!==env.VERCEL_URL||!/^[a-f0-9]{64}$/.test(env.ZYLO_RELEASE_REVIEW_KEY||''))return false;
 const expires=Date.parse(env.ZYLO_RELEASE_REVIEW_EXPIRES_AT||'');if(!Number.isFinite(expires)||expires<=now||expires-now>2*3600000)return false;
 const a=Buffer.from(authorization||''),b=Buffer.from('Bearer '+env.ZYLO_RELEASE_REVIEW_KEY);return a.length===b.length&&timingSafeEqual(a,b);
}
export function productionReleaseReview(env:Environment=process.env):Review|null{
 if(env.ZYLO_RELEASE_REVIEW_MODE!=='1'||env.VERCEL_ENV!=='production')return null;
 const expiresAt=Date.parse(env.ZYLO_RELEASE_REVIEW_EXPIRES_AT||'');if(Number.isFinite(expiresAt)&&expiresAt<=Date.now())return null;
 assert(Number.isFinite(expiresAt)&&expiresAt-Date.now()<=2*3600000&&env.VERCEL==='1'&&env.VERCEL_PROJECT_ID===PROJECT&&env.ZYLO_RELEASE_TEAM_ID===TEAM);
 assert(/^dpl_[A-Za-z0-9]+$/.test(env.VERCEL_DEPLOYMENT_ID||'')&&/^[a-f0-9]{40}$/.test(env.ZYLO_RELEASE_SOURCE_COMMIT||'')&&/^zylo-buylo-[a-z0-9-]+\.vercel\.app$/.test(env.VERCEL_URL||''));
 assert(!env.NODE_DEBUG&&!env.NODE_DEBUG_NATIVE&&!env.SSLKEYLOGFILE&&!env.NODE_EXTRA_CA_CERTS&&(env.NODE_TLS_REJECT_UNAUTHORIZED===undefined||env.NODE_TLS_REJECT_UNAUTHORIZED==='1'));
 assert(env.DATABASE_URL&&env.DATABASE_URL===env.DIRECT_DATABASE_URL);
 const database=new URL(env.DATABASE_URL!);assert(database.protocol==='postgresql:'&&database.hostname==='aws-1-ap-south-1.pooler.supabase.com'&&database.port==='5432'&&database.pathname==='/postgres'&&decodeURIComponent(database.username)==='postgres.'+PRODUCTION&&database.password&&database.searchParams.get('sslmode')==='verify-full'&&database.searchParams.get('sslrootcert')==='certificates/supabase-root-2021.crt'&&!env.DATABASE_URL!.includes(STAGING));
 const queryKeys=[...database.searchParams.keys()];assert(new Set(queryKeys).size===queryKeys.length&&queryKeys.every(k=>['sslmode','sslrootcert','application_name'].includes(k)));
 assert(createHash('sha256').update(fs.readFileSync('certificates/supabase-root-2021.crt')).digest('hex')===CA_SHA256);
 for(const name of ['SUPABASE_URL','NEXT_PUBLIC_SUPABASE_URL'])assert(env[name]==='https://'+PRODUCTION+'.supabase.co');
 for(const [name,role,prefix] of [['SUPABASE_SERVICE_ROLE_KEY','service_role','sb_secret_'],['NEXT_PUBLIC_SUPABASE_ANON_KEY','anon','sb_publishable_']]){const key=env[name]||'';assert(key.length>=24);if(!key.startsWith(prefix)){const claims=JSON.parse(Buffer.from(key.split('.')[1]||'','base64url').toString());assert(claims.ref===PRODUCTION&&claims.role===role);}}
 assert(env.JWT_SECRET&&env.ZYLO_QUOTE_PREVIEW_MODE===undefined&&env.ZYLO_ACCEPTANCE_TARGET===undefined&&env.ZYLO_PREVIEW_CATALOG_SCHEMA===undefined&&env.ZYLO_PREVIEW_GUARD!=='1'&&env.NEXT_PUBLIC_ZYLO_PREVIEW_GUARD!=='1');
 const evidence={project:PROJECT,team:TEAM,sourceCommit:env.ZYLO_RELEASE_SOURCE_COMMIT!,deployment:env.VERCEL_DEPLOYMENT_ID!,hostname:env.VERCEL_URL!,expiresAt,production:PRODUCTION,stagingExcluded:true,database:'postgres',username:'postgres.'+PRODUCTION,host:database.hostname,port:5432,tls:'verify-full',caSHA256:CA_SHA256};
 return{...evidence,fingerprint:createHash('sha256').update(JSON.stringify(evidence)).digest('hex')};
}
// Passive socket evidence only, installed before the normal shared application pool connects.
export function observeReleasePool(pool:Pool,env:Environment=process.env){if(!productionReleaseReview(env)||observed.has(pool))return;observed.add(pool);pool.on('connect',client=>{const socket=(client as unknown as {connection:{stream:{encrypted?:boolean;authorized?:boolean;getProtocol?:()=>string|null}}}).connection.stream;const protocol=socket.getProtocol?.()||null;proofs.set(pool,{lease:randomUUID(),authorized:socket.encrypted===true&&socket.authorized===true&&['TLSv1.2','TLSv1.3'].includes(protocol||''),protocol});});pool.on('error',()=>proofs.delete(pool));}
export async function attestProductionReleaseRole(tx:Prisma.TransactionClient,pool:Pool){
 await tx.$executeRaw`SET TRANSACTION READ ONLY`;
 const start=proofs.get(pool);assert(start?.authorized);
 const [identity]=await tx.$queryRaw<Array<{session_user:string;current_user:string;database:string;version:string;read_only:string;pid:number}>>`SELECT session_user::text AS session_user,current_user::text AS current_user,current_database()::text AS database,current_setting('server_version') AS version,current_setting('transaction_read_only') AS read_only,pg_backend_pid() AS pid`;
 const [role]=await tx.$queryRaw<Array<{rolname:string;rolsuper:boolean;rolbypassrls:boolean;rolcreaterole:boolean;rolcreatedb:boolean}>>`SELECT rolname::text,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb FROM pg_roles WHERE rolname=current_user`;
 const memberships=await tx.$queryRaw<Array<{rolname:string}>>`SELECT r.rolname::text FROM pg_roles r CROSS JOIN pg_roles s WHERE s.rolname=session_user AND s.oid<>r.oid AND pg_has_role(s.oid,r.oid,'MEMBER') ORDER BY r.rolname`;
 const access=await tx.$queryRaw<Array<{table_name:string;present:boolean;rls:boolean|null;owner_role:string|null;can_select:boolean;can_insert:boolean;can_update:boolean;can_delete:boolean;anon_select:boolean;authenticated_select:boolean}>>`SELECT x.name AS table_name,c.oid IS NOT NULL AS present,c.relrowsecurity AS rls,pg_get_userbyid(c.relowner)::text AS owner_role,COALESCE(has_table_privilege(current_user,c.oid,'SELECT'),false) AS can_select,COALESCE(has_table_privilege(current_user,c.oid,'INSERT'),false) AS can_insert,COALESCE(has_table_privilege(current_user,c.oid,'UPDATE'),false) AS can_update,COALESCE(has_table_privilege(current_user,c.oid,'DELETE'),false) AS can_delete,COALESCE(has_table_privilege(a.oid,c.oid,'SELECT'),false) AS anon_select,COALESCE(has_table_privilege(u.oid,c.oid,'SELECT'),false) AS authenticated_select FROM (VALUES ('PaymentAttempt'),('PaymentOrderBinding'),('PaymentEvent'),('PaymentReconciliation'),('PaymentUnmatchedEvent'),('StockSaleEvidence'),('StockRestoreEvidence'),('StockRestorationReconciliation'),('ReturnReceipt'),('ReturnReceiptItem'),('ReturnStockDisposition'),('ReturnRefundOperation'),('ExchangeRequest'),('ExchangeEvent')) x(name) LEFT JOIN pg_class c ON c.oid=to_regclass(format('public.%I',x.name)) LEFT JOIN pg_roles a ON a.rolname='anon' LEFT JOIN pg_roles u ON u.rolname='authenticated' ORDER BY x.name`;
 const [end]=await tx.$queryRaw<Array<{pid:number}>>`SELECT pg_backend_pid() AS pid`;assert(identity&&role&&identity.read_only==='on'&&identity.session_user==='postgres'&&identity.current_user==='postgres'&&identity.database==='postgres'&&end?.pid===identity.pid&&proofs.get(pool)?.lease===start?.lease);
 return{scope:'SAME_APPLICATION_PRISMA_READ_ONLY_METADATA_NOT_FUNCTIONAL_PERMISSION_ACCEPTANCE',identity:{session_user:identity.session_user,current_user:identity.current_user,database:identity.database,version:identity.version,read_only:identity.read_only},role,memberships,access,tls:{authorized:true,protocol:start!.protocol},elevatedRoleReviewRequired:role.rolsuper||role.rolbypassrls||role.rolcreatedb||role.rolcreaterole};
}
export async function productionGatewayReadOnly(env:Environment=process.env,transport:typeof fetch=fetch){const statuses:Record<string,number>={};for(const [name,key]of [['unauthenticated',undefined],['publishable',env.NEXT_PUBLIC_SUPABASE_ANON_KEY],['secret',env.SUPABASE_SERVICE_ROLE_KEY]]){const r=await transport('https://'+PRODUCTION+'.supabase.co/auth/v1/settings',{method:'GET',headers:key?{apikey:key}:{},redirect:'error',signal:AbortSignal.timeout(10000)});statuses[name!]=r.status;await r.body?.cancel();}assert([401,403].includes(statuses.unauthenticated)&&statuses.publishable===200&&statuses.secret===200);return{production:PRODUCTION,statuses,sourceWrites:false};}
