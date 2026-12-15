import { AsyncLocalStorage } from 'node:async_hooks';

const loginWrite = new AsyncLocalStorage<{ userId: string; active: boolean; consumed: boolean }>();

// Only the login handler calls this around one security-counter update.
// It cannot authorize catalog updates, nested writes, raw SQL or transactions.
export async function withPreviewLoginSecurityWrite<T>(userId: string, action: () => Promise<T>): Promise<T> {
  if (typeof userId !== 'string' || !userId || userId.length > 128) throw Error('PREVIEW_LOGIN_WRITE_BLOCKED');
  const grant = { userId, active: true, consumed: false };
  // PrismaPromise is lazy: assimilate it while this scope is still active.
  try { return await loginWrite.run(grant, async () => await action()); }
  finally { grant.active = false; }
}

export function consumePreviewLoginSecurityWrite(model: string | undefined, operation: string, args: unknown) {
  const grant = loginWrite.getStore();
  if (!grant?.active || grant.consumed || model !== 'User' || operation !== 'update' || !args || typeof args !== 'object') return false;
  const input = args as Record<string, unknown>;
  if (Object.keys(input).sort().join(',') !== 'data,where') return false;
  const where = input.where as Record<string, unknown>, data = input.data as Record<string, unknown>;
  if (!where || Object.keys(where).join(',') !== 'id' || where.id !== grant.userId || !data ||
    Object.keys(data).sort().join(',') !== 'failedLoginAttempts,lockedUntil') return false;
  if (!Number.isSafeInteger(data.failedLoginAttempts) || (data.failedLoginAttempts as number) < 0 || (data.failedLoginAttempts as number) > 10000) return false;
  if (data.lockedUntil !== null && (!(data.lockedUntil instanceof Date) || !Number.isFinite(data.lockedUntil.getTime()) ||
    data.lockedUntil.getTime() <= Date.now() || data.lockedUntil.getTime() > Date.now() + 60 * 60000)) return false;
  grant.consumed = true;
  return true;
}
