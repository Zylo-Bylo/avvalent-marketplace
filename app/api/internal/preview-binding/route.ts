import { NextRequest, NextResponse } from 'next/server';
import { attestationAuthorized, isGuardedPreview, runtimeBinding } from '@/lib/preview-policy';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store, max-age=0', 'X-Robots-Tag': 'noindex, nofollow' };
  if (!isGuardedPreview(process.env) || request.nextUrl.hostname !== process.env.VERCEL_URL ||
    !attestationAuthorized(request.headers.get('authorization'), process.env)) {
    return NextResponse.json({ status: 'NOT_FOUND' }, { status: 404, headers });
  }
  try {
    return NextResponse.json(runtimeBinding(process.env), { headers });
  } catch {
    return NextResponse.json({ verdict: 'UNKNOWN', productionExclusion: 'UNVERIFIED' }, { status: 503, headers });
  }
}
