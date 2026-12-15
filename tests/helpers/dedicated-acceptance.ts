import { createHash,createHmac } from 'node:crypto';
import { rootCertificates } from 'node:tls';

export function dedicatedAcceptanceFixture() {
  const dbHost='zylo-acceptance-300-a.synthetic.us-east-1.rds.amazonaws.com';
  const database=`postgresql://zylo_catalog_acceptance_writer:synthetic@${dbHost}:5432/zylo_acceptance_300_a?sslmode=verify-full`;
  const ca=rootCertificates[0], key='a'.repeat(64), account='123456789012';
  const object=`https://zylo-acceptance-${account}-300-a.s3.us-east-1.amazonaws.com/preview-catalog-test/zb-stg-at-300-20261109-a/synthetic.png`;
  const date=new Date().toISOString().replace(/[:-]|\.\d{3}/g,'');
  const signed=(headers:string)=>object+'?'+new URLSearchParams({
    'X-Amz-Algorithm':'AWS4-HMAC-SHA256','X-Amz-Credential':`ASIA${'A'.repeat(16)}/${date.slice(0,8)}/us-east-1/s3/aws4_request`,
    'X-Amz-Date':date,'X-Amz-Expires':'3600','X-Amz-SignedHeaders':headers,'X-Amz-Signature':'b'.repeat(64),'X-Amz-Security-Token':'synthetic',
  });
  const env={ VERCEL_ENV:'preview',VERCEL_URL:'zylo-buylo-synthetic.vercel.app',VERCEL_DEPLOYMENT_ID:'dpl_synthetic',
    VERCEL_PROJECT_ID:'prj_KYyr0ldIdiNLThhyCVq1jDAQRfxY',ZYLO_PREVIEW_TEAM_ID:'team_u65NXxpRF4RdmU2jgzLMTlnm',ZYLO_PREVIEW_GUARD:'1',
    NEXT_PUBLIC_ZYLO_ACCEPTANCE_ONLY:'1',ZYLO_PREVIEW_CATALOG_SCHEMA:'zylo_catalog_acceptance',ZYLO_PREVIEW_SOURCE_COMMIT:'8'.repeat(40),
    DATABASE_URL:database,DIRECT_DATABASE_URL:database,ZYLO_ACCEPTANCE_DB_CA_PEM:ca,ZYLO_ACCEPTANCE_STORAGE_PUT_URL:signed('content-type;host;if-none-match;x-amz-expected-bucket-owner'),
    ZYLO_ACCEPTANCE_STORAGE_GET_URL:signed('host;x-amz-expected-bucket-owner'),JWT_SECRET:'d'.repeat(64),ZYLO_PREVIEW_ATTESTATION_KEY:key,ZYLO_PREVIEW_KEY_BINDING_PROOF:'' };
  const claims={mode:'DEDICATED_RDS_S3',run:'zb-stg-at-300-20261109-a',team:env.ZYLO_PREVIEW_TEAM_ID,appProject:env.VERCEL_PROJECT_ID,
    sourceCommit:env.ZYLO_PREVIEW_SOURCE_COMMIT,dbHost,dbCaSHA256:createHash('sha256').update(ca).digest('hex'),awsAccount:account,
    expiresAt:Date.now()+45*60_000,browserReadOnlyApproved:true,browserLoginApproved:true,loginEmails:['vendor.staging@zylo-buylo.com']};
  const sign=(values:Record<string,string|undefined>, fields:Partial<typeof claims>={})=>{
    const body=Buffer.from(JSON.stringify({...claims,...fields})).toString('base64url');
    const mac=createHmac('sha256',key).update(JSON.stringify([body,values.DATABASE_URL,values.DIRECT_DATABASE_URL,values.ZYLO_ACCEPTANCE_DB_CA_PEM,
      values.ZYLO_ACCEPTANCE_STORAGE_PUT_URL,values.ZYLO_ACCEPTANCE_STORAGE_GET_URL,values.JWT_SECRET||''])).digest('base64url');
    return {...values,ZYLO_PREVIEW_KEY_BINDING_PROOF:body+'.'+mac};
  };
  return {env:{...env,...sign(env)},sign};
}
