import { ResourceScope } from '@toolbox/src/core/resources.js';
import { privateHttpRequest } from '@toolbox/src/shared/private-sync-http.js';
import { createRecordingCloud } from '../../userscript/recording-cloud.mjs';
import { createCloudLink } from './cloud-link.mjs';

const offlineAccount = { id: '', nickname: '' };

export function createAndroidRecordingCloud(window, bridge, send) {
  let account = offlineAccount, priorState = '', sequence = 0;
  const http = new Map();
  const scope = new ResourceScope();
  scope.listen(window, 'pagehide', event => {
    if (event.persisted) return;
    scope.dispose();
    link.reset();
    for (const finish of http.values()) finish(0, '同步界面已关闭');
    delete window.__sgsolPrivateSyncResponse;
  });

  window.__sgsolPrivateSyncResponse = (id, status, text, last) => {
    const receive = http.get(id);
    if (!receive) return false;
    receive(status, text, last);
    return true;
  };
  function privateHttp(request, signal) {
    const { url, body } = privateHttpRequest(request, window.location.origin);
    return new Promise((resolve, reject) => {
      if (signal.aborted) { reject(signal.reason); return; }
      const id = ++sequence;
      const response = [];
      const abort = () => {
        finish(0, '已取消');
        bridge.cancelSync(id);
      };
      function finish(status, text) {
        if (!http.delete(id)) return;
        signal.removeEventListener('abort', abort);
        if (status) resolve({ status, text });
        else reject(new Error(text));
      }
      http.set(id, (status, text, last) => {
        if (!status) { finish(status, text); return; }
        response.push(text);
        if (last) finish(status, response.join(''));
      });
      signal.addEventListener('abort', abort, { once: true });
      try { bridge.sync(id, url, body, request.device ?? ''); }
      catch (error) { finish(0, error.message); }
    });
  }

  const cloud = createRecordingCloud(window, scope, () => account, {
    privateHttp,
    onDownloaded: () => publish('downloaded'),
    onUpdated: kinds => publish(kinds),
  });
  const usingAccount = job => ([id, ...args], signal) => {
    if (!id || id !== account.id || scope.closed) throw new Error('当前账号已变更');
    return job(id, args, signal);
  };
  const link = createCloudLink(window, send, {
    readLedger: usingAccount(id => cloud.ledger.readHistory(id)),
    exchangeLedger: usingAccount((id, [data], signal) => cloud.ledger.exchange(id, data, signal)),
    syncMatches: usingAccount((id, [rows, names, options], signal) => cloud.matches(id, rows, signal, names, options)),
    readReplay: usingAccount(async (id, [connection, gameId], signal) => {
      const current = () => id === account.id && !signal.aborted;
      const bytes = await cloud.matches.readReplay(connection, gameId, signal, current);
      if (!bytes || !current()) return null;
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      return window.btoa(binary);
    }),
  });

  function publish(detail) {
    if (scope.closed) return;
    const id = account.id, { managed, backup, ledger } = cloud;
    const state = { account: id, connected: managed.available(id), canUpload: backup.canUpload(id),
      caughtUp: backup.caughtUp(id), downloadStatus: ledger.downloadStatus(id), cacheKey: ledger.cacheKey(id) };
    const json = JSON.stringify(state);
    if (detail || json !== priorState) {
      priorState = json;
      send({ type: 'cloudState', state, detail });
    }
  }
  scope.interval(publish, 500);
  return {
    cloud, receive: link.receive,
    account(next) {
      const previous = account.id;
      account = next ?? offlineAccount;
      if (previous !== account.id) link.reset();
      publish();
    },
    uploadLedger: id => link.request('uploadLedger', [id], scope.signal),
    uploadVerifiedMatches: id => link.request('uploadMatches', [id], scope.signal),
  };
}
