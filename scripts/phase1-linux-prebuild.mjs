import {smokePackagedProduction} from './phase1-production-smoke.mjs';
import fs from 'node:fs';import path from 'node:path';import net from 'node:net';import {execFileSync,spawn} from 'node:child_process';import {createHash} from 'node:crypto';
import {materializeRuntimeReferences,includePublicCA,smokePackagedRole} from './phase1-packaged-smoke.mjs';
const target=process.argv[2]??'preview';if(!['preview','production'].includes(target)||process.argv.length>3)throw Error('EXPLICIT_BUILD_TARGET_REQUIRED');
const root=process.cwd(),out=path.join(root,'release-evidence',...(target==='production'?['production']:[]));fs.mkdirSync(out,{recursive:true});
const archiveName='deployable-'+target+'.tgz';
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=(p)=>fs.readFileSync(path.join(root,p));
const receipt={scope:target==='production'?'PRODUCTION_PREBUILD_ONLY_NOT_LIVE_RELEASE_ADMISSION':'PREVIEW_PREBUILD_ONLY_NOT_PRODUCTION_ADMISSION',requestedBuildTarget:target,startedUTC:new Date().toISOString(),status:'BLOCKED',sourceCommit:null,node:process.version,vercelCLI:null,credentialsProvided:false,network:null,buildExit:null,approvalPendingRoute:null,artifactSHA256:null};
function stop(code){throw Error(code);}
async function unreachable(host,port){return new Promise(resolve=>{const s=net.connect({host,port});s.setTimeout(1500);s.once('connect',()=>{s.destroy();resolve(false);});s.once('error',()=>resolve(true));s.once('timeout',()=>{s.destroy();resolve(true);});});}
try{
 receipt.sourceCommit=read('.release-source-commit').toString().trim();receipt.sourceArchiveSHA256=read('.release-source-archive-sha256').toString().trim();if(!/^[a-f0-9]{40}$/.test(receipt.sourceCommit)||!/^[a-f0-9]{64}$/.test(receipt.sourceArchiveSHA256))stop('SOURCE_PROVENANCE_REQUIRED');
 if(process.platform!=='linux'||process.version!=='v24.15.0'||process.getuid()===0)stop('LINUX_NODE_NONROOT_REQUIRED');
 if(!/^NoNewPrivs:\s+1$/m.test(fs.readFileSync('/proc/self/status','utf8')))stop('NO_NEW_PRIVILEGES_REQUIRED');
 const permitted=new Set(['PATH','HOME','CI','NEXT_TELEMETRY_DISABLED','VERCEL_TELEMETRY_DISABLED','CHECKPOINT_DISABLE','PRISMA_HIDE_UPDATE_MESSAGE','NODE_OPTIONS','ZYLO_PREVIEW_BUILD','DATABASE_URL','DIRECT_DATABASE_URL','NPM_CONFIG_CACHE','NPM_CONFIG_OFFLINE','NPM_CONFIG_IGNORE_SCRIPTS','NPM_CONFIG_AUDIT','NPM_CONFIG_FUND']);
 if(Object.keys(process.env).some(k=>!permitted.has(k))||process.env.NODE_OPTIONS!=='--max-old-space-size=3072'||process.env.ZYLO_PREVIEW_BUILD!=='1')stop('UNEXPECTED_BUILD_ENVIRONMENT');
 for(const n of ['DATABASE_URL','DIRECT_DATABASE_URL'])if(process.env[n]!=='postgresql://build_disabled:build_disabled@127.0.0.1:1/build_disabled')stop('BUILD_DATABASE_SENTINEL_REQUIRED');
 for(const name of fs.readdirSync(root))if(/^\.env(?:\.|$)/.test(name)&&!['.env.example','.env.production.example'].includes(name))stop('SOURCE_ENV_FILE_FOUND');
 const routes=execFileSync('ip',['route'],{encoding:'utf8'});if(routes.trim())stop('EXTERNAL_ROUTE_PRESENT');
 receipt.network={uid:process.getuid(),noNewPrivileges:true,routeTableEmpty:true,networkNamespace:fs.readlinkSync('/proc/self/ns/net'),dbDestinationUnreachable:await unreachable('1.1.1.1',5432),providerDestinationUnreachable:await unreachable('1.1.1.1',443),environmentNames:Object.keys(process.env).sort()};
 if(!receipt.network.dbDestinationUnreachable||!receipt.network.providerDestinationUnreachable)stop('NETWORK_NEGATIVE_CONTROL_FAILED');
 fs.writeFileSync(path.join(out,'network-boundary.json'),JSON.stringify(receipt.network,null,2));
 receipt.lockfileSHA256=hash(read('package-lock.json'));
 const cli='/tmp/zylo-cli/node_modules/vercel/dist/vc.js';
 const cliPackage=JSON.parse(fs.readFileSync('/tmp/zylo-cli/node_modules/vercel/package.json','utf8'));receipt.vercelCLI=cliPackage.version;if(receipt.vercelCLI!=='59.5.0')stop('VERCEL_VERSION_MISMATCH');
 fs.mkdirSync('.vercel',{recursive:true});fs.writeFileSync('.vercel/project.json',JSON.stringify({projectId:'prj_KYyr0ldIdiNLThhyCVq1jDAQRfxY',orgId:'team_u65NXxpRF4RdmU2jgzLMTlnm',projectName:'zylo-buylo',settings:{framework:'nextjs',rootDirectory:null,installCommand:'npm ci',buildCommand:'npm run vercel-build',outputDirectory:null,nodeVersion:'24.x'}}));fs.writeFileSync('.vercel/.env.'+target+'.local','');
 // Each target receives a clean compiled output; only the isolated source copy is touched.
 if(target==='production')for(const relative of ['.next','.vercel/output']){const p=path.resolve(root,relative);if(!p.startsWith(root+path.sep)||fs.existsSync(p)&&fs.lstatSync(p).isSymbolicLink())stop('CLEAN_BUILD_OUTPUT_PATH_REQUIRED');fs.rmSync(p,{recursive:true,force:true});}
 const child=spawn(process.execPath,[cli,'build','--yes',...(target==='production'?['--prod']:[])],{cwd:root,env:process.env,stdio:'inherit'});receipt.buildExit=await new Promise((r,j)=>{child.once('exit',r);child.once('error',j);});if(receipt.buildExit!==0)stop('VERCEL_PREBUILD_FAILED');
 const config=JSON.parse(read('.vercel/output/config.json'));if(config.version!==3)stop('BUILD_OUTPUT_VERSION_REQUIRED');const buildMeta=JSON.parse(read('.vercel/output/builds.json'));if(buildMeta.target!==target)stop('COMPILED_TARGET_MISMATCH');receipt.vercelBuildTarget=buildMeta.target;receipt.cronCount=Array.isArray(config.crons)?config.crons.length:0;if(receipt.cronCount!==0)stop('UNREVIEWED_CRON_CONFIGURATION');
 const lambda=path.join(root,'.vercel/output/functions/vendor/approval-pending.func/.vc-config.json');const staticPage=path.join(root,'.vercel/output/static/vendor/approval-pending.html');
 receipt.approvalPendingRoute={functionPresent:fs.existsSync(lambda),staticPresent:fs.existsSync(staticPage)};if(!receipt.approvalPendingRoute.functionPresent&&!receipt.approvalPendingRoute.staticPresent)stop('APPROVAL_PENDING_OUTPUT_MISSING');
 const outputRoot=path.join(root,'.vercel/output');receipt.runtimeReferences=materializeRuntimeReferences(outputRoot,root);receipt.publicCATrust=includePublicCA(outputRoot,path.join(root,'certificates/supabase-root-2021.crt'));let checkedFunctions=0;
 function verifyFunctions(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.name.endsWith('.func')){const cfg=JSON.parse(fs.readFileSync(path.join(p,'.vc-config.json'),'utf8'));if(cfg.runtime!=='nodejs24.x'||typeof cfg.handler!=='string')stop('FUNCTION_RUNTIME_OR_HANDLER_INVALID');const handler=path.resolve(p,cfg.handler);if(!fs.existsSync(handler)||!fs.realpathSync(handler).startsWith(outputRoot+path.sep))stop('FUNCTION_HANDLER_REFERENCE_MISSING');checkedFunctions++;}else if(e.isDirectory())verifyFunctions(p);}}
 verifyFunctions(path.join(outputRoot,'functions'));if(!checkedFunctions)stop('NO_FUNCTIONS_VERIFIED');
 const appPaths=JSON.parse(read('.next/server/app-paths-manifest.json')),approvalCode=appPaths['/vendor/approval-pending/page'];
 if(typeof approvalCode!=='string'||!fs.existsSync(path.join(root,'.next/server',approvalCode)))stop('APPROVAL_PENDING_SOURCE_REFERENCE_MISSING');
 receipt.functionReferences={count:checkedFunctions,allHandlersPresent:true,runtime:'nodejs24.x',approvalPendingCompiledSourcePresent:true};
 let files=0;function scan(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory()){scan(p);continue;}if(e.isSymbolicLink()){const resolved=fs.realpathSync(p);if(!resolved.startsWith(path.join(root,'.vercel/output')+path.sep))stop('ARTIFACT_LINK_ESCAPE');continue;}if(/^\.env(?:\.|$)/.test(e.name)||/\.(?:db|dump|gcm|pfx|p12)$/.test(e.name))stop('FORBIDDEN_ARTIFACT_FILE');const b=fs.readFileSync(p);if(!b.includes(0)&&(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(b.toString())||/\b(?:sk_live_[A-Za-z0-9]{18,}|AKIA[A-Z0-9]{16}|ghp_[A-Za-z0-9]{30,})\b/.test(b.toString())))stop('CREDENTIAL_PATTERN_IN_ARTIFACT');files++;}}
 scan(path.join(root,'.vercel/output'));receipt.outputFiles=files;
 execFileSync('tar',['--sort=name','--mtime=@0','--owner=0','--group=0','--numeric-owner','-czf',path.join(out,archiveName),'-C',root,'.vercel/output'],{stdio:'inherit'});
 receipt.archivePrefix='.vercel/output';
 const artifact=fs.readFileSync(path.join(out,archiveName));if(artifact.length>100*1024*1024)stop('ARTIFACT_SIZE_BUDGET_EXCEEDED');receipt.artifactBytes=artifact.length;receipt.artifactSHA256=hash(artifact);
 receipt.packagedSmoke=await smokePackagedRole(path.join(out,archiveName),receipt.sourceCommit);if(receipt.packagedSmoke.status!=='PASS')stop('PACKAGED_RUNTIME_SMOKE_BLOCKED');receipt.productionCompatibility=await smokePackagedProduction(path.join(out,archiveName),receipt.sourceCommit);if(receipt.productionCompatibility.status!=='PASS')stop('PRODUCTION_CONTEXT_COMPATIBILITY_BLOCKED');receipt.status='PASS';
}catch(e){receipt.errorCategory=/^[A-Z0-9_]+$/.test(e.message)?e.message:'BUILD_FAILURE_REDACTED';console.error(receipt.errorCategory);process.exitCode=1;}finally{receipt.finishedUTC=new Date().toISOString();fs.writeFileSync(path.join(out,'build-receipt.json'),JSON.stringify(receipt,null,2));}
