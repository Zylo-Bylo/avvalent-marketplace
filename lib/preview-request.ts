import { headers } from 'next/headers';
import { admittedRequest, admissionFromHeaders, readOnlyAdmission, isGuardedPreview, STAGING_REFERENCE } from './preview-policy';
import { isDedicatedAcceptance } from './acceptance-target';

export async function assertPreviewDataAccess(): Promise<void | 'read-only'> {
  if (process.env.ZYLO_PREVIEW_BUILD === '1') throw new Error('PREVIEW_BUILD_DATA_ACCESS_DISABLED');
  if (!isGuardedPreview(process.env)) return;
  try {
    const incoming = await headers();
    if (incoming.get('host') === process.env.VERCEL_URL &&
      (!incoming.get('x-forwarded-host') || incoming.get('x-forwarded-host') === process.env.VERCEL_URL) &&
      admittedRequest(admissionFromHeaders(incoming), process.env)) return readOnlyAdmission(admissionFromHeaders(incoming)) ? 'read-only' : undefined;
  } catch { /* no HTTP context, including a background job: deny */ }
  throw new Error('PREVIEW_DATA_ACCESS_QUARANTINED');
}

export async function guardedProviderFetch(input: RequestInfo | URL, init?: RequestInit) {
  const access = await assertPreviewDataAccess();
  if (isDedicatedAcceptance(process.env)) throw new Error('PREVIEW_PROVIDER_DESTINATION_BLOCKED');
  const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  if (access === 'read-only' && !['GET','HEAD'].includes(method)) throw new Error('PREVIEW_READ_ONLY_PROVIDER');
  if (isGuardedPreview(process.env)) {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.origin !== `https://${STAGING_REFERENCE}.supabase.co` || url.username || url.password) {
      throw new Error('PREVIEW_PROVIDER_DESTINATION_BLOCKED');
    }
    return fetch(input, { ...init, redirect: 'error' });
  }
  return fetch(input, init);
}
