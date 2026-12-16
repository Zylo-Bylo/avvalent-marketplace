import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { previewPostgresOptions } from './preview-postgres';

type TLSProof = { lease: string; authorized: boolean; protocol: string | null };
declare global { var zyloPreviewRuntimeTLS: Map<string, TLSProof> | undefined; }

export function createPreviewRuntimePool(value: string, fingerprint: string) {
  const pool = new Pool({ ...previewPostgresOptions(value), max: 2,
    connectionTimeoutMillis: 5000, idleTimeoutMillis: 5000 });
  pool.on('connect', client => {
    const socket = (client as unknown as { connection: { stream: {
      encrypted?: boolean; authorized?: boolean; getProtocol?: () => string | null; destroy: () => void;
    } } }).connection.stream;
    const protocol = socket.getProtocol?.() || null;
    const authorized = socket.encrypted === true && socket.authorized === true &&
      (protocol === 'TLSv1.2' || protocol === 'TLSv1.3');
    global.zyloPreviewRuntimeTLS ??= new Map();
    global.zyloPreviewRuntimeTLS.set(fingerprint, { lease: randomUUID(), authorized, protocol });
    if (!authorized) socket.destroy();
  });
  pool.on('error', () => { global.zyloPreviewRuntimeTLS?.delete(fingerprint); });
  return pool;
}

export function previewRuntimeTLS(fingerprint: string) {
  const proof = global.zyloPreviewRuntimeTLS?.get(fingerprint);
  if (!proof?.authorized) throw new Error('PREVIEW_RUNTIME_TLS_UNVERIFIED');
  return { ...proof };
}
