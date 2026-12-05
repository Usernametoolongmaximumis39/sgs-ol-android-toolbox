import { BATTLE_BACKUP_ORIGIN, BATTLE_CONTRIBUTION_ORIGIN, BATTLE_LOOKUP_URL } from '../shared/battle-contributions.js';

const endpoints = new Set(['share', 'unshare', 'contribute']);

export function createDevBattleContribution(win) {
  return createBattleContribution(win, [BATTLE_CONTRIBUTION_ORIGIN, BATTLE_BACKUP_ORIGIN]);
}

export function createBattleContribution(win, origins = [new URL(BATTLE_LOOKUP_URL).origin]) {
  let preferred = origins[0];
  return async (path, body, device, signal) => {
    if (!endpoints.has(path)) throw new Error('contribution_endpoint');
    const headers = { 'Content-Type': 'application/json' };
    if (device) headers.Authorization = `Bearer ${device}`;
    for (const origin of [preferred, ...origins.filter(origin => origin !== preferred)]) {
      if (signal.aborted) break;
      const request = new AbortController();
      const abort = () => request.abort();
      signal.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(abort, 6500);
      let response;
      try {
        response = await win.fetch(`${origin}/api/${path}`, { method: 'POST', headers,
          credentials: 'omit', redirect: 'error', cache: 'no-store', body: JSON.stringify(body), signal: request.signal });
      } catch { continue; }
      finally { clearTimeout(timer); signal.removeEventListener('abort', abort); }
      if (signal.aborted) break;
      if (response.ok) { preferred = origin; return true; }
      if (path === 'share' && response.status === 409) return false;
      if (response.status !== 429 && response.status < 500) break;
    }
    if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
    throw new Error('contribution_request');
  };
}
