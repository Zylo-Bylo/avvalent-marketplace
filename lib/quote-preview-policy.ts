import { timingSafeEqual } from 'node:crypto';
export const QUOTE_STAGING_REF='tltcnxuhrqweyxpxjdtd';
export class QuotePreviewError extends Error { constructor(public code:string,public status=503){super(code);} }
export type QuotePreviewConfig={mode:'attest-only'|'quote-read-only';deployment:string;commit:string;artifact:string;role:string;hosts:string[];orders:string[];emails:string[];local:boolean;allowLogin:boolean;reviewer:string;expiresAt:number;runId:string};
export function quotePreviewRequested(env:NodeJS.ProcessEnv=process.env){return env.ZYLO_QUOTE_PREVIEW_MODE!==undefined || (env.VERCEL_ENV==='preview' && env.ZYLO_PREVIEW_GUARD!=='1');}
export function readQuotePreviewConfig(env:NodeJS.ProcessEnv=process.env):QuotePreviewConfig|null{
 if(!quotePreviewRequested(env))return null;
 const fail=()=>{throw new QuotePreviewError('QUOTE_PREVIEW_CONFIGURATION_REQUIRED');};
 if(env.VERCEL_ENV!=='preview'||!['attest-only','quote-read-only'].includes(env.ZYLO_QUOTE_PREVIEW_MODE||''))fail();
 const local=env.ZYLO_QUOTE_PREVIEW_LOCAL_TEST==='1';if(local&&(env.VERCEL||env.NODE_ENV==='production'))fail();
 if(!local&&env.VERCEL!=='1')fail();
 if(env.ZYLO_QUOTE_PREVIEW_TEAM_ID!=='team_u65NXxpRF4RdmU2jgzLMTlnm'||env.ZYLO_QUOTE_PREVIEW_PROJECT_ID!=='prj_KYyr0ldIdiNLThhyCVq1jDAQRfxY'||env.ZYLO_QUOTE_PREVIEW_STAGING_REF!==QUOTE_STAGING_REF)fail();
 const expiresAt=Date.parse(env.ZYLO_QUOTE_PREVIEW_EXPIRES_AT||''),runId=env.ZYLO_QUOTE_PREVIEW_RUN_ID||'';if(!Number.isFinite(expiresAt)||expiresAt<=Date.now()||expiresAt-Date.now()>30*60*1000||! /^[A-Za-z0-9_-]{5,100}$/.test(runId))fail();
 const deployment=env.ZYLO_QUOTE_PREVIEW_DEPLOYMENT_ID||'',commit=env.ZYLO_QUOTE_PREVIEW_SOURCE_COMMIT||'',artifact=env.ZYLO_QUOTE_PREVIEW_ARTIFACT_SHA256||'',role=env.ZYLO_QUOTE_PREVIEW_DB_ROLE||'',reviewer=env.ZYLO_QUOTE_PREVIEW_REVIEWER_TOKEN||'';
 if(!/^dpl_[A-Za-z0-9_-]{4,100}$/.test(deployment)||env.VERCEL_DEPLOYMENT_ID!==deployment||!/^[a-f0-9]{40}$/.test(commit)||env.VERCEL_GIT_COMMIT_SHA!==commit||!/^[a-f0-9]{64}$/.test(artifact)||!/^[a-z_][a-z0-9_]{0,62}$/.test(role)||['postgres','service_role','anon','authenticated','authenticator'].includes(role)||!/^[A-Za-z0-9_-]{32,256}$/.test(reviewer)||!env.JWT_SECRET||env.JWT_SECRET.length<32)fail();
 if((env.NODE_TLS_REJECT_UNAUTHORIZED!==undefined&&env.NODE_TLS_REJECT_UNAUTHORIZED!=='1')||env.SSLKEYLOGFILE)fail();
 let db:URL;try{db=new URL(env.DATABASE_URL||'');}catch{return fail();}if(!['postgres:','postgresql:'].includes(db.protocol)||!db.password||db.hash)fail();
 const dbUser=decodeURIComponent(db.username);if(local){if(db.hostname!=='127.0.0.1'||!/^quote_guard_[a-z0-9_]+$/.test(db.pathname.slice(1))||dbUser!==role)fail();}else if(db.hostname!=='aws-1-ap-south-1.pooler.supabase.com'||Number(db.port||5432)!==5432||db.pathname!=='/postgres'||dbUser!==role+'.'+QUOTE_STAGING_REF)fail();
 const list=(v:string|undefined,max:number)=>{const a=(v||'').split(',').map(x=>x.trim()).filter(Boolean);if(!a.length||a.length>max||new Set(a).size!==a.length)fail();return a;};
 const hosts=list(env.ZYLO_QUOTE_PREVIEW_HOSTS,10),orders=list(env.ZYLO_QUOTE_PREVIEW_ORDER_IDS,20),emails=list(env.ZYLO_QUOTE_PREVIEW_EMAILS,10);
 if(hosts.some(x=>local?!/^127\.0\.0\.1:\d{4,5}$/.test(x):! /^[a-z0-9-]+\.vercel\.app$/.test(x))||orders.some(x=>! /^[A-Za-z0-9_-]{1,100}$/.test(x))||emails.some(x=>x!==x.toLowerCase()||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)))fail();
 return{mode:env.ZYLO_QUOTE_PREVIEW_MODE as QuotePreviewConfig['mode'],deployment,commit,artifact,role,hosts,orders,emails,local,reviewer,expiresAt,runId,allowLogin:env.ZYLO_QUOTE_PREVIEW_ALLOW_LOGIN==='1'};
}
export function reviewerMatches(value:string|null,c:QuotePreviewConfig){if(!value)return false;const a=Buffer.from(value),b=Buffer.from(c.reviewer);if(a.length!==b.length)return false;return timingSafeEqual(a,b);}
export function previewRequestFailure(request:Request):{code:string;status:number}|null{
 if(!quotePreviewRequested())return null;
 try{const c=readQuotePreviewConfig()!;const u=new URL(request.url),p=u.pathname,m=request.method.toUpperCase();const incomingHost=request.headers.get('host')||u.host;const localInternal=c.local&&u.hostname==='localhost'&&incomingHost==='127.0.0.1:'+u.port;if(!c.hosts.includes(incomingHost)||(u.host!==incomingHost&&!localInternal)||(!c.local&&u.protocol!=='https:'))return{code:'QUOTE_PREVIEW_TARGET_REJECTED',status:403};
 if(m==='GET'&&/^\/_next\/static\//.test(p))return null;
 if(!reviewerMatches(request.headers.get('x-zylo-quote-reviewer'),c))return{code:'QUOTE_PREVIEW_REVIEWER_REQUIRED',status:403};
 if(p==='/api/internal/quote-preview-attestation'&&m==='POST')return null;
 if(c.mode!=='quote-read-only')return{code:'QUOTE_PREVIEW_QUARANTINED',status:403};
 if(p==='/login'&&m==='GET'&&c.allowLogin)return null;
 if(p==='/api/auth/login'&&m==='POST'&&c.allowLogin)return null;
 if(p==='/api/auth/me'&&m==='GET')return null;
 const page=p.match(/^\/quote-preview\/([A-Za-z0-9_-]+)$/),quote=p.match(/^\/api\/orders\/([A-Za-z0-9_-]+)\/after-sale-quote$/);
 if(page&&m==='GET'&&c.orders.includes(page[1]))return null;if(quote&&m==='POST'&&c.orders.includes(quote[1]))return null;
 return{code:'QUOTE_PREVIEW_ROUTE_BLOCKED',status:403};
 }catch{return{code:'QUOTE_PREVIEW_CONFIGURATION_REQUIRED',status:503};}
}
