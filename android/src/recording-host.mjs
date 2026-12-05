import { recordingAccount } from '../../userscript/recording.mjs';
import { BACKUP_RESTORED, SYNC_HISTORY_UPDATED } from '@toolbox/src/shared/sync-paths.js';

export function installRemoteCloud(runtime) {
  const account = recordingAccount(runtime);
  let view = {}, link;
  const forAccount = id => id && id === view.account && id === account().id;
  const notify = (type, detail) => {
    const window = runtime.window;
    const event = new window.Event(type);
    event.detail = detail;
    window.dispatchEvent(event);
  };
  const request = (method, id, args, signal) => {
    if (!link || !forAccount(id)) return Promise.reject(new Error('当前账号已变更或同步尚未就绪'));
    return link.request(method, [id, ...args], signal);
  };
  const available = id => Boolean(forAccount(id) && view.canUpload);
  const cacheKey = id => forAccount(id) ? view.cacheKey : undefined;
  return {
    account, connect: value => { link = value; },
    update(state, detail) {
      if (state?.account && state.account !== account().id) return;
      view = state ?? {};
      if (detail === 'downloaded') notify(BACKUP_RESTORED);
      else if (Array.isArray(detail)) notify(SYNC_HISTORY_UPDATED, detail);
    },
    managed: { available: id => Boolean(forAccount(id) && view.connected) },
    ledger: { available, cacheKey, localBackup: true,
      downloadStatus: id => forAccount(id) ? view.downloadStatus : undefined,
      readHistory: id => request('readLedger', id, []),
      exchange: (id, data, signal) => request('exchangeLedger', id, [data], signal),
    },
    matches: Object.assign((id, rows, signal, names, options) => request('syncMatches', id, [rows, names, options], signal), {
      available, cacheKey, localBackup: true, backfillReady: id => forAccount(id) && view.caughtUp,
      async readReplay(connection, gameId, signal, current) {
        const bytes = await request('readReplay', account().id, [connection, gameId], signal);
        return current() && bytes ? Uint8Array.from(runtime.window.atob(bytes), char => char.charCodeAt(0)) : null;
      },
    }),
  };
}
