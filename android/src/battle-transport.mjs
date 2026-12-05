import { DEVICE_PROOF } from '@toolbox/src/shared/battle-contributions.js';

const aborted = () => Object.assign(new Error('战绩贡献请求已取消'), { name: 'AbortError' });
let sequence = 0;

export function createNativeBattleTransport(runtime, call) {
  try { if (call('supportsBattleContribution') !== true) return null; }
  catch { return null; }
  const { window, scope } = runtime;
  const pending = new Map();
  const receive = (id, status) => pending.get(id)?.receive(status);
  window.__sgsol4399BattleResponse = receive;
  scope.add(() => {
    for (const job of pending.values()) job.cancel();
    if (window.__sgsol4399BattleResponse === receive) delete window.__sgsol4399BattleResponse;
  });
  return {
    createDeviceProof() {
      const proof = call('newBattleDeviceProof');
      if (typeof proof !== 'string' || !DEVICE_PROOF.test(proof)) throw new Error('公开授权凭据生成失败');
      return proof;
    },
    openLookup() { call('openBattleLookup'); },
    request(path, body, device, signal) {
      return new Promise((resolve, reject) => {
        if (signal.aborted || scope.signal.aborted) { reject(aborted()); return; }
        const id = ++sequence;
        function finish(error, result) {
          if (!pending.delete(id)) return;
          signal.removeEventListener('abort', onAbort);
          window.clearTimeout(timer);
          if (error) reject(error);
          else resolve(result);
        }
        function cancel(error = aborted()) {
          finish(error);
          try { call('cancelBattleContribution', id); } catch { /* The native client may already have stopped. */ }
        }
        const onAbort = () => cancel();
        const timer = window.setTimeout(() => cancel(new Error('战绩贡献请求超时')), 13000);
        pending.set(id, { cancel: onAbort, receive(status) {
          if (status >= 200 && status < 300) finish(null, true);
          else if (path === 'share' && status === 409) finish(null, false);
          else finish(new Error('contribution_request'));
        } });
        signal.addEventListener('abort', onAbort, { once: true });
        try {
          if (call('startBattleContribution', id, path, JSON.stringify(body), device ?? '') !== true) {
            finish(new Error('contribution_request'));
          }
        } catch (error) { finish(error); }
      });
    },
  };
}
