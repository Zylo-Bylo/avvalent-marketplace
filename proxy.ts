import {quotePreviewRequestBlock} from '@/lib/quote-preview-http';
import {quotePreviewRequested} from '@/lib/quote-preview-policy';
import { NextRequest, NextResponse } from 'next/server';
import { previewDecision, admissionFromHeaders, ownerApprovedBrowserView, ownerApprovedBrowserLogin, PREVIEW_ACCESS_PATH, readOnlyAdmission, approvedProductImageTest, PREVIEW_PRODUCT_IMAGE_PATH } from './lib/preview-policy';
import { catalogAcceptanceOperation, CATALOG_ACCEPTANCE_SAVE_PATH } from './lib/preview-policy';
import { isDedicatedAcceptance } from './lib/acceptance-target';

const catalogAcceptancePaths = new Set([
  '/', '/login', '/vendor/dashboard', '/vendor/dashboard/upload',
  '/api/auth/login', '/api/auth/me', '/api/auth/logout', '/api/vendor/products',
  '/api/vendor/orders', '/api/vendor/notifications', '/api/categories', '/api/category-templates',
  PREVIEW_ACCESS_PATH, '/api/internal/preview-binding', PREVIEW_PRODUCT_IMAGE_PATH, CATALOG_ACCEPTANCE_SAVE_PATH,
]);

function legacyProxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const acceptance = isDedicatedAcceptance(process.env);
  if (acceptance &&
      !catalogAcceptancePaths.has(pathname) && !pathname.startsWith('/_next/static/')) {
    return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  }
  const decision = previewDecision(request.nextUrl.pathname, request.method, request.nextUrl.hostname,
    request.headers.get('authorization'), admissionFromHeaders(request.headers), process.env);
  // Browser sessions authorize viewing only. Existing explicit-header workflows remain separately gated.
  const browserWrite = decision === 'PASS' && !['GET', 'HEAD'].includes(request.method) &&
    (readOnlyAdmission(admissionFromHeaders(request.headers)) || !request.headers.get('x-zylo-preview-admission') && admissionFromHeaders(request.headers));
  const approvedLogin = decision === 'PASS' && request.method === 'POST' &&
    request.nextUrl.pathname === '/api/auth/login' && ownerApprovedBrowserLogin(process.env) &&
    request.headers.get('origin') === `https://${process.env.VERCEL_URL}` &&
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json';
  const approvedImageTest = !acceptance && decision === 'PASS' && request.nextUrl.pathname === PREVIEW_PRODUCT_IMAGE_PATH &&
    approvedProductImageTest(request, process.env);
  const catalogWrite = browserWrite && catalogAcceptanceOperation(request, process.env);
  if (decision === 'BLOCK' || browserWrite && !approvedLogin && !approvedImageTest && !catalogWrite) {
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
  if (acceptance && pathname === '/') {
    return NextResponse.redirect(new URL('/login?role=vendor', request.url), 303);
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

export function proxy(request: NextRequest) {
 if(quotePreviewRequested()) {const blocked=quotePreviewRequestBlock(request);if(blocked)return blocked;return NextResponse.next();}
 return legacyProxy(request);
}
