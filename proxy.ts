import { NextRequest, NextResponse } from 'next/server';
import { previewDecision } from './lib/preview-policy';

export function proxy(request: NextRequest) {
  const decision = previewDecision(request.nextUrl.pathname, request.method, request.nextUrl.hostname,
    request.headers.get('authorization'), request.headers.get('x-zylo-preview-admission'), process.env);
  if (decision === 'BLOCK') {
    return NextResponse.json({ error: 'PREVIEW_QUARANTINED' }, { status: 503,
      headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' } });
  }
  if (request.nextUrl.hostname === 'www.zylo-buylo.com') {
    const url = request.nextUrl.clone();
    url.hostname = 'zylo-buylo.com';
    return NextResponse.redirect(url, 308);
  }

  return NextResponse.next();
}

export const config = {
  matcher: '/:path*',
};
