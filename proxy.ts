import { NextRequest, NextResponse } from 'next/server';
import { previewDecision, admissionFromHeaders, ownerApprovedBrowserView, ownerApprovedBrowserLogin, PREVIEW_ACCESS_PATH, readOnlyAdmission, approvedProductImageTest, PREVIEW_PRODUCT_IMAGE_PATH } from './lib/preview-policy';

export function proxy(request: NextRequest) {
  const decision = previewDecision(request.nextUrl.pathname, request.method, request.nextUrl.hostname,
    request.headers.get('authorization'), admissionFromHeaders(request.headers), process.env);
  // Browser sessions authorize viewing only. Existing explicit-header workflows remain separately gated.
  const browserWrite = decision === 'PASS' && !['GET', 'HEAD'].includes(request.method) &&
    (readOnlyAdmission(admissionFromHeaders(request.headers)) || !request.headers.get('x-zylo-preview-admission') && admissionFromHeaders(request.headers));
  const approvedLogin = decision === 'PASS' && request.method === 'POST' &&
    request.nextUrl.pathname === '/api/auth/login' && ownerApprovedBrowserLogin(process.env) &&
    request.headers.get('origin') === `https://${process.env.VERCEL_URL}` &&
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json';
  const approvedImageTest = decision === 'PASS' && request.nextUrl.pathname === PREVIEW_PRODUCT_IMAGE_PATH &&
    approvedProductImageTest(request, process.env);
  if (decision === 'BLOCK' || browserWrite && !approvedLogin && !approvedImageTest) {
    if (decision === 'BLOCK' && request.method === 'GET' && !request.nextUrl.pathname.startsWith('/api/') &&
      !request.nextUrl.pathname.startsWith('/_next/') && request.nextUrl.hostname === process.env.VERCEL_URL &&
      ownerApprovedBrowserView(process.env)) {
      const response = NextResponse.redirect(new URL(PREVIEW_ACCESS_PATH, request.url), 303);
      response.headers.set('Cache-Control', 'private, no-store');
      return response;
    }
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
