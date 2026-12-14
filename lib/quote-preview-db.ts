import fs from 'node:fs';import path from 'node:path';import {createHash,randomUUID,X509Certificate} from 'node:crypto';import pg from 'pg';
import {QUOTE_STAGING_REF,QuotePreviewError,type QuotePreviewConfig} from './quote-preview-policy';
type TLSProof={lease:string;authorized:boolean;protocol:string|null};declare global {var quotePreviewTLSProof:TLSProof|undefined;}
export function quoteTLSProof(){if(!global.quotePreviewTLSProof?.authorized)throw new QuotePreviewError('QUOTE_PREVIEW_TLS_EVIDENCE_REQUIRED');return{...global.quotePreviewTLSProof!};}
export function createQuotePool(c:QuotePreviewConfig){
 const fail=()=>{throw new QuotePreviewError('QUOTE_PREVIEW_DB_BINDING_REJECTED');};let u:URL;try{u=new URL(process.env.DATABASE_URL||'');}catch{return fail();}
 const host=u.hostname,port=Number(u.port||5432),database=decodeURIComponent(u.pathname.slice(1)),user=decodeURIComponent(u.username),password=decodeURIComponent(u.password);
 if(!['postgres:','postgresql:'].includes(u.protocol)||u.hash||!password||/[\x00\r\n]/.test(password))fail();
 if(c.local){if(host!=='127.0.0.1'||!/^quote_guard_[a-z0-9_]+$/.test(database)||user!==c.role||port<1024)fail();}
 else if(host!=='aws-1-ap-south-1.pooler.supabase.com'||port!==5432||database!=='postgres'||user!==c.role+'.'+QUOTE_STAGING_REF)fail();
 const seen=new Set<string>();for(const[k,v]of u.searchParams){if(seen.has(k)||!['schema','sslmode','connection_limit','pool_timeout'].includes(k)||(k==='schema'&&v!=='public')||(k==='sslmode'&&!['require','verify-ca','verify-full'].includes(v)))fail();seen.add(k);}
 const caPath=c.local?process.env.ZYLO_QUOTE_PREVIEW_LOCAL_CA_FILE:path.join(process.cwd(),'certificates/supabase-root-2021.crt');if(!caPath)fail();
 let ca:Buffer;try{ca=fs.readFileSync(caPath!);}catch{return fail();}const cert=new X509Certificate(ca!);const fingerprint=createHash('sha256').update(ca!).digest('hex');
 const expected=c.local?process.env.ZYLO_QUOTE_PREVIEW_LOCAL_CA_SHA256:'1dcaafbf6fda7f21e34ff35825c1a1354408ea11e5839157e690af851c73453a';if(fingerprint!==expected||!cert.ca||Date.now()<Date.parse(cert.validFrom)||Date.now()>Date.parse(cert.validTo))fail();
 const pool=new pg.Pool({host,port,database,user,password,max:1,connectionTimeoutMillis:5000,idleTimeoutMillis:10000,ssl:{ca:ca!,servername:c.local?'localhost':host,minVersion:'TLSv1.2'},options:'-c statement_timeout=5000 -c lock_timeout=2000 -c search_path=pg_catalog,public'});
 pool.on('connect',client=>{const socket=(client as unknown as {connection:{stream:{encrypted?:boolean;authorized?:boolean;getProtocol?:()=>string|null;destroy:()=>void}}}).connection.stream;global.quotePreviewTLSProof={lease:randomUUID(),authorized:socket.encrypted===true&&socket.authorized===true,protocol:socket.getProtocol?.()||null};if(!global.quotePreviewTLSProof.authorized)socket.destroy();});pool.on('error',()=>{global.quotePreviewTLSProof=undefined;});return pool;
}
