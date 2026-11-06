import { headers } from 'next/headers';
import { admittedRequest, admissionFromHeaders, isGuardedPreview, STAGING_REFERENCE } from './preview-policy';

export async function assertPreviewDataAccess() {
  if (process.env.ZYLO_PREVIEW_BUILD === '1') throw new Error('PREVIEW_BUILD_DATA_ACCESS_DISABLED');
  if (!isGuardedPreview(process.env)) return;
  try {
    const incoming = await headers();
    if (incoming.get('host') === process.env.VERCEL_URL &&
      (!incoming.get('x-forwarded-host') || incoming.get('x-forwarded-host') === process.env.VERCEL_URL) &&
      admittedRequest(admissionFromHeaders(incoming), process.env)) return;
  } catch { /* no HTTP context, including a background job: deny */ }
  throw new Error('PREVIEW_DATA_ACCESS_QUARANTINED');
}

export async function guardedProviderFetch(input: RequestInfo | URL, init?: RequestInit) {
  await assertPreviewDataAccess();
  if (isGuardedPreview(process.env)) {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.origin !== `https://${STAGING_REFERENCE}.supabase.co` || url.username || url.password) {
      throw new Error('PREVIEW_PROVIDER_DESTINATION_BLOCKED');
    }
    return fetch(input, { ...init, redirect: 'error' });
  }
  return fetch(input, init);
}
