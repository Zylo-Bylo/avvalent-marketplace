import { NextRequest, NextResponse } from 'next/server';
import { attestationAuthorized, isGuardedPreview, runtimeBinding, runtimeFieldStatus } from '@/lib/preview-policy';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store, max-age=0', 'X-Robots-Tag': 'noindex, nofollow' };
  if (!isGuardedPreview(process.env) || request.nextUrl.hostname !== process.env.VERCEL_URL ||
    !attestationAuthorized(request.headers.get('authorization'), process.env)) {
    return NextResponse.json({ status: 'NOT_FOUND' }, { status: 404, headers });
  }
  try {
    const binding = runtimeBinding(process.env);
    if (request.nextUrl.searchParams.get('mode') === 'role') {
      if (binding.verdict !== 'STAGING_MATCH') {
        return NextResponse.json({ error: 'PREVIEW_ROLE_REVIEWER_REQUIRED' }, { status: 403, headers });
      }
      try {
        const { inspectPreviewRuntimeRole } = await import('@/lib/prisma');
        const evidence = await inspectPreviewRuntimeRole(request.headers.get('authorization'), request.nextUrl.hostname);
        return NextResponse.json({ deploymentId: binding.deploymentId, sourceCommit: binding.sourceCommit,
          fingerprint: binding.fingerprint, projectRef: 'tltcnxuhrqweyxpxjdtd', evidence,
          ...(!evidence.identityMatch ? { error: 'PREVIEW_RUNTIME_ROLE_MISMATCH' } : {}) },
        { status: evidence.identityMatch ? 200 : 503, headers });
      } catch (error) {
        const e = error as { code?: unknown; meta?: { code?: unknown }; message?: string };
        const code = e.meta?.code ?? e.code;
        const allowed = ['42501','28P01','42P01','42703','57014','P2028','ETIMEDOUT','ECONNRESET','ENOTFOUND',
          'ERR_TLS_CERT_ALTNAME_INVALID','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_VERIFY_LEAF_SIGNATURE','CERT_HAS_EXPIRED'];
        const controls = ['PREVIEW_RUNTIME_TLS_UNVERIFIED','PREVIEW_RUNTIME_ROLE_UNVERIFIED','PREVIEW_RUNTIME_ROLE_REVIEWER_REQUIRED'];
        const category = typeof code === 'string' && allowed.includes(code) ? code :
          controls.includes(e.message || '') ? e.message : 'UNRECOGNIZED_RUNTIME_ERROR_REDACTED';
        return NextResponse.json({ error: 'PREVIEW_RUNTIME_ROLE_UNVERIFIED', category }, { status: 503, headers });
      }
    }
    return NextResponse.json(binding, { headers });
  } catch {
    return NextResponse.json({ verdict: 'UNKNOWN', productionExclusion: 'UNVERIFIED', diagnostics: runtimeFieldStatus(process.env) }, { status: 503, headers });
  }
}
