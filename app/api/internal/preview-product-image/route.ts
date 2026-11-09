import { NextRequest, NextResponse } from 'next/server';
import { approvedPreviewLoginEmail, approvedProductImageTest, catalogAcceptanceOperation, STAGING_REFERENCE } from '@/lib/preview-policy';
import { getAuthSession } from '@/lib/session-cookies';
import { acceptanceObject, advanceAcceptance } from '@/lib/catalog-acceptance';

export const runtime = 'nodejs';
const fixture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGNwDLhDEmIY1TCqYfhqAABwwm0Q4QiYCgAAAABJRU5ErkJggg==', 'base64');
const testEmail = 'vendor.staging@zylo-buylo.com';
const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: NextRequest) {
  const acceptance = process.env.ZYLO_PREVIEW_CATALOG_SCHEMA !== undefined;
  const admitted = () => acceptance ? catalogAcceptanceOperation(request, process.env) === 'image' : approvedProductImageTest(request, process.env);
  if (request.nextUrl.origin !== `https://${process.env.VERCEL_URL}` || !admitted()) {
    return NextResponse.json({ error: 'PREVIEW_IMAGE_TEST_NOT_ADMITTED' }, { status: 403, headers });
  }
  const session = await getAuthSession();
  if (!session || session.role !== 'VENDOR') {
    return NextResponse.json({ error: 'VENDOR_SESSION_REQUIRED' }, { status: 403, headers });
  }
  const database = await import('@/lib/prisma');
  const { prisma } = database;
  const vendor = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { role: true, email: true, emailVerified: true, vendorProfile: { select: { status: true } } },
  });
  if (vendor?.role !== 'VENDOR' || vendor.email !== testEmail || !vendor.emailVerified ||
      vendor.vendorProfile?.status !== 'APPROVED' || !approvedPreviewLoginEmail(vendor.email, process.env)) {
    return NextResponse.json({ error: 'APPROVED_STAGING_VENDOR_REQUIRED' }, { status: 403, headers });
  }
  const reader = request.body?.getReader();
  if (!reader) return NextResponse.json({ error: 'SYNTHETIC_IMAGE_REQUIRED' }, { status: 400, headers });
  const bytes = Buffer.alloc(fixture.length);
  let offset = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    if (offset + chunk.value.length > bytes.length) {
      await reader.cancel();
      return NextResponse.json({ error: 'SYNTHETIC_IMAGE_REQUIRED' }, { status: 400, headers });
    }
    bytes.set(chunk.value, offset);
    offset += chunk.value.length;
  }
  if (offset !== fixture.length || !fixture.equals(bytes)) {
    return NextResponse.json({ error: 'SYNTHETIC_IMAGE_REQUIRED' }, { status: 400, headers });
  }
  if (!admitted()) {
    return NextResponse.json({ error: 'PREVIEW_IMAGE_TEST_EXPIRED' }, { status: 403, headers });
  }
  const origin = `https://${STAGING_REFERENCE}.supabase.co`;
  const object = acceptance ? acceptanceObject : `zylo-buylo-uploads/preview-image-test/${process.env.VERCEL_DEPLOYMENT_ID}/synthetic.png`;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  if (acceptance) {
    try {
      await database.catalogAcceptanceTransaction(request, 'image', tx => advanceAcceptance(tx, request, 'image', session, 0, 1));
    } catch {
      return NextResponse.json({ error: 'CATALOG_ACCEPTANCE_DENIED' }, { status: 403, headers });
    }
  }
  try {
    const result = await fetch(`${origin}/storage/v1/object/${object}`, {
      method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'image/png', 'x-upsert': 'false', 'cache-control': '0' },
      body: new Uint8Array(bytes),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    await result.body?.cancel();
    if (result.ok) {
      if (acceptance) await database.catalogAcceptanceTransaction(request, 'image', tx => advanceAcceptance(tx, request, 'image', session, 1, 2));
      return NextResponse.json({ url: `${origin}/storage/v1/object/public/${object}` }, { headers });
    }
    return NextResponse.json({ error: 'STAGING_TEST_OBJECT_WRITE_REJECTED' }, { status: 502, headers });
  } catch {
    return NextResponse.json({ error: 'STAGING_TEST_OBJECT_WRITE_UNVERIFIED' }, { status: 502, headers });
  }
}
