import { NextRequest, NextResponse } from 'next/server';
import { approvedPreviewLoginEmail, approvedProductImageTest, STAGING_REFERENCE } from '@/lib/preview-policy';
import { getAuthSession } from '@/lib/session-cookies';

export const runtime = 'nodejs';
const fixture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGNwDLhDEmIY1TCqYfhqAABwwm0Q4QiYCgAAAABJRU5ErkJggg==', 'base64');
const testEmail = 'vendor.staging@zylo-buylo.com';
const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: NextRequest) {
  if (request.nextUrl.origin !== `https://${process.env.VERCEL_URL}` || !approvedProductImageTest(request, process.env)) {
    return NextResponse.json({ error: 'PREVIEW_IMAGE_TEST_NOT_ADMITTED' }, { status: 403, headers });
  }
  const session = await getAuthSession();
  if (!session || session.role !== 'VENDOR') {
    return NextResponse.json({ error: 'VENDOR_SESSION_REQUIRED' }, { status: 403, headers });
  }
  const { prisma } = await import('@/lib/prisma');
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
  if (!approvedProductImageTest(request, process.env)) {
    return NextResponse.json({ error: 'PREVIEW_IMAGE_TEST_EXPIRED' }, { status: 403, headers });
  }
  const origin = `https://${STAGING_REFERENCE}.supabase.co`;
  const object = `zylo-buylo-uploads/preview-image-test/${process.env.VERCEL_DEPLOYMENT_ID}/synthetic.png`;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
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
      return NextResponse.json({ url: `${origin}/storage/v1/object/public/${object}` }, { headers });
    }
    return NextResponse.json({ error: 'STAGING_TEST_OBJECT_WRITE_REJECTED' }, { status: 502, headers });
  } catch {
    return NextResponse.json({ error: 'STAGING_TEST_OBJECT_WRITE_UNVERIFIED' }, { status: 502, headers });
  }
}
