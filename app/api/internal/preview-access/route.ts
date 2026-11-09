import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { admittedRequest, isGuardedPreview, PREVIEW_COOKIE, runtimeBinding, ownerApprovedBrowserView, signAdmission } from '@/lib/preview-policy';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store, max-age=0', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
function correctHost(request: NextRequest) {
  return process.env.VERCEL_ENV === 'preview' && isGuardedPreview(process.env) &&
    request.nextUrl.protocol === 'https:' && request.nextUrl.hostname === process.env.VERCEL_URL;
}

// The signed capability stays in a URL fragment, never a query/request URL or referrer.
export async function GET(request: NextRequest) {
  if (!correctHost(request)) return new NextResponse(null, { status: 404, headers });
  const catalog = process.env.ZYLO_PREVIEW_CATALOG_SCHEMA !== undefined;
  if (!catalog && ownerApprovedBrowserView(process.env)) {
    const binding = runtimeBinding(process.env);
    const ticket = signAdmission({ policy: binding.policy, deploymentId: binding.deploymentId,
      fingerprint: binding.fingerprint, expiresAt: Date.now() + 14 * 60000, access: 'read-only' }, process.env.ZYLO_PREVIEW_ATTESTATION_KEY!);
    // Commit a same-origin page before navigation, so Strict cookies also work after Vercel SSO redirects.
    const nonce = randomBytes(16).toString('hex');
    const entry = binding.catalogAcceptanceSchema ? '/login?role=vendor' : '/products';
    const response = new NextResponse(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Opening protected Preview</title><body data-preview-mode="read-only"><main><p>Opening your verified preview…</p><a href="${entry}">Continue to Preview</a></main><script nonce="${nonce}">location.replace('${entry}');</script></body></html>`,
      { headers: { ...headers, 'Content-Type':'text/html; charset=utf-8', 'Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'` } });
    response.cookies.set(PREVIEW_COOKIE,ticket,{httpOnly:true,secure:true,sameSite:'strict',path:'/',maxAge:840});
    return response;
  }
  const nonce = randomBytes(16).toString('hex');
  return new NextResponse(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Zylo-Buylo protected Preview</title><body><main><h1>Protected Preview</h1><p id="status">Verifying your read-only Preview session…</p></main><script nonce="${nonce}">
  (async()=>{const ticket=new URLSearchParams(location.hash.slice(1)).get('admission');history.replaceState(null,'',location.pathname);if(!ticket)throw Error();const r=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({ticket})});if(!r.ok)throw Error();location.replace('${catalog ? '/login?role=vendor' : '/products'}');})().catch(()=>{document.getElementById('status').textContent='Preview access is missing or expired. Request a fresh verified access link.';});
  </script></body></html>`, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'` } });
}

export async function POST(request: NextRequest) {
  if (!correctHost(request) || request.headers.get('origin') !== `https://${process.env.VERCEL_URL}` ||
    !request.headers.get('content-type')?.startsWith('application/json')) return new NextResponse(null, { status: 403, headers });
  try {
    const reader = request.body?.getReader(); if (!reader) throw Error();
    const chunks: Uint8Array[] = []; let size = 0;
    while (true) { const x = await reader.read(); if (x.done) break; size += x.value.length; if (size > 4096) { await reader.cancel(); throw Error(); } chunks.push(x.value); }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (typeof body.ticket !== 'string' || !admittedRequest(body.ticket, process.env)) throw Error();
    const binding = runtimeBinding(process.env); // no DB connection; configuration must still match at activation.
    const claims = JSON.parse(Buffer.from(body.ticket.split('.')[0], 'base64url').toString('utf8'));
    const response = NextResponse.json({ status: 'READ_ONLY_PREVIEW_SESSION' }, { headers });
    const readOnlyTicket = signAdmission({policy:binding.policy,deploymentId:binding.deploymentId,fingerprint:binding.fingerprint,expiresAt:claims.expiresAt,access:'read-only',
      ...(claims.catalogAcceptanceRun ? {catalogAcceptanceRun:claims.catalogAcceptanceRun,catalogAcceptanceEmail:claims.catalogAcceptanceEmail} : {})},process.env.ZYLO_PREVIEW_ATTESTATION_KEY!);
    response.cookies.set(PREVIEW_COOKIE, readOnlyTicket, { httpOnly: true, secure: true, sameSite: 'strict', path: '/',
      maxAge: Math.min(900, Math.floor((claims.expiresAt - Date.now()) / 1000)) });
    return response;
  } catch { return NextResponse.json({ status: 'PREVIEW_ACCESS_DENIED' }, { status: 403, headers }); }
}
