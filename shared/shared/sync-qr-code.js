import { base64url, fromBase64url } from './base64url.js';
import { privateSyncOrigin } from './private-sync-http.js';

const prefix = 'SGSQR1.';

export function syncQrCode({ mode, origin, signer, grant }) {
  const parts = [mode === 'public' ? 1 : 0, origin, signer, grant];
  return prefix + base64url(new TextEncoder().encode(JSON.stringify(parts)));
}

export function readSyncQrCode(code) {
  if (typeof code !== 'string' || !code.startsWith(prefix) || code.length > 768) throw new Error('invalid_scan_code');
  try {
    const parts = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fromBase64url(code.slice(prefix.length))));
    if (!Array.isArray(parts) || parts.length !== 4) throw new Error();
    const [kind, origin, signer, grant] = parts;
    if (![0, 1].includes(kind) || typeof origin !== 'string' || privateSyncOrigin(origin) !== origin ||
        kind === 1 && !origin.startsWith('https:') || fromBase64url(signer, 65)[0] !== 4) throw new Error();
    fromBase64url(grant, 32);
    return { mode: kind === 1 ? 'public' : 'private', origin, signer, grant };
  } catch { throw new Error('invalid_scan_code'); }
}
