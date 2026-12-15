import { NextRequest, NextResponse } from 'next/server';
import { approvedPreviewLoginEmail, approvedProductImageTest, catalogAcceptanceOperation, runtimeBinding, STAGING_REFERENCE } from '@/lib/preview-policy';
import { getAuthSession } from '@/lib/session-cookies';
import { acceptanceImage, advanceAcceptance } from '@/lib/catalog-acceptance';
import { isDedicatedAcceptance } from '@/lib/acceptance-target';
import { assertPreviewDataAccess } from '@/lib/preview-request';

export const runtime = 'nodejs';
const fixture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGNwDLhDEmIY1TCqYfhqAABwwm0Q4QiYCgAAAABJRU5ErkJggg==', 'base64');
const testEmail = 'vendor.staging@zylo-buylo.com';
const headers = { 'Cache-Control': 'private, no-store' };

async function approvedVendor(session: NonNullable<Awaited<ReturnType<typeof getAuthSession>>>) {
  if (session.role !== 'VENDOR') return false;
  const { prisma } = await import('@/lib/prisma');
  const vendor = await prisma.user.findUnique({where:{id:session.userId},
    select:{role:true,email:true,emailVerified:true,vendorProfile:{select:{status:true}}}});
  return vendor?.role==='VENDOR'&&vendor.email===testEmail&&vendor.emailVerified&&vendor.vendorProfile?.status==='APPROVED'&&
    approvedPreviewLoginEmail(vendor.email,process.env);
}

async function exactPng(body: ReadableStream<Uint8Array> | null) {
  const reader=body?.getReader();
  if (!reader) return false;
  const bytes=Buffer.alloc(fixture.length);
  let offset=0;
  try {
    while (true) {
      const chunk=await reader.read();
      if (chunk.done) break;
      if (offset+chunk.value.length>bytes.length) { await reader.cancel(); return false; }
      bytes.set(chunk.value,offset);
      offset+=chunk.value.length;
    }
  } finally { reader.releaseLock(); }
  return offset===fixture.length&&fixture.equals(bytes);
}

function acceptanceBucketHeaders() {
  const binding=runtimeBinding(process.env);
  if (!('awsAccount' in binding) || !binding.awsAccount) throw Error('CATALOG_ACCEPTANCE_DENIED');
  return {'x-amz-expected-bucket-owner':binding.awsAccount};
}

export async function GET(request: NextRequest) {
  try {
    if (!isDedicatedAcceptance(process.env)||request.nextUrl.origin!==`https://${process.env.VERCEL_URL}`||
        await assertPreviewDataAccess()!=='read-only') return new NextResponse(null,{status:404,headers});
    const session=await getAuthSession();
    if (!session||!await approvedVendor(session)) return new NextResponse(null,{status:404,headers});
    const result=await fetch(process.env.ZYLO_ACCEPTANCE_STORAGE_GET_URL!,{headers:acceptanceBucketHeaders(),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
    if (!result.ok) { await result.body?.cancel(); return new NextResponse(null,{status:404,headers}); }
    if (!await exactPng(result.body)) return new NextResponse(null,{status:502,headers});
    return new NextResponse(new Uint8Array(fixture),{headers:{...headers,'Content-Type':'image/png','X-Content-Type-Options':'nosniff'}});
  } catch { return new NextResponse(null,{status:404,headers}); }
}

export async function POST(request: NextRequest) {
  const acceptance = isDedicatedAcceptance(process.env);
  const admitted = () => acceptance ? catalogAcceptanceOperation(request, process.env) === 'image' : approvedProductImageTest(request, process.env);
  if (request.nextUrl.origin !== `https://${process.env.VERCEL_URL}` || !admitted()) {
    return NextResponse.json({ error: 'PREVIEW_IMAGE_TEST_NOT_ADMITTED' }, { status: 403, headers });
  }
  const session = await getAuthSession();
  if (!session || session.role !== 'VENDOR') {
    return NextResponse.json({ error: 'VENDOR_SESSION_REQUIRED' }, { status: 403, headers });
  }
  const database = await import('@/lib/prisma');
  if (!await approvedVendor(session)) {
    return NextResponse.json({ error: 'APPROVED_STAGING_VENDOR_REQUIRED' }, { status: 403, headers });
  }
  if (!await exactPng(request.body)) {
    return NextResponse.json({ error: 'SYNTHETIC_IMAGE_REQUIRED' }, { status: 400, headers });
  }
  if (!admitted()) {
    return NextResponse.json({ error: 'PREVIEW_IMAGE_TEST_EXPIRED' }, { status: 403, headers });
  }
  const origin = `https://${STAGING_REFERENCE}.supabase.co`;
  const object = `zylo-buylo-uploads/preview-image-test/${process.env.VERCEL_DEPLOYMENT_ID}/synthetic.png`;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  if (acceptance) {
    try {
      await database.catalogAcceptanceTransaction(request, 'image', tx => advanceAcceptance(tx, request, 'image', session, 0, 1));
    } catch {
      return NextResponse.json({ error: 'CATALOG_ACCEPTANCE_DENIED' }, { status: 403, headers });
    }
  }
  try {
    const result = await fetch(acceptance ? process.env.ZYLO_ACCEPTANCE_STORAGE_PUT_URL! : `${origin}/storage/v1/object/${object}`, {
      method: acceptance ? 'PUT' : 'POST',
      headers: acceptance ? {...acceptanceBucketHeaders(),'content-type':'image/png','if-none-match':'*'} :
        {apikey:key,authorization:`Bearer ${key}`,'content-type':'image/png','x-upsert':'false','cache-control':'0'},
      body: new Uint8Array(fixture),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    await result.body?.cancel();
    if (result.ok) {
      if (acceptance) await database.catalogAcceptanceTransaction(request, 'image', tx => advanceAcceptance(tx, request, 'image', session, 1, 2));
      return NextResponse.json({ url: acceptance ? acceptanceImage : `${origin}/storage/v1/object/public/${object}` }, { headers });
    }
    return NextResponse.json({ error: 'STAGING_TEST_OBJECT_WRITE_REJECTED' }, { status: 502, headers });
  } catch {
    return NextResponse.json({ error: 'STAGING_TEST_OBJECT_WRITE_UNVERIFIED' }, { status: 502, headers });
  }
}
