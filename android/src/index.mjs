import { boot } from '../../userscript/boot.mjs';
import { queueMicrotask } from './compat.mjs';
import { mountOverlayHost } from './overlay-host.mjs';
import { installRemoteCloud } from './recording-host.mjs';
import { createNativeBattleTransport } from './battle-transport.mjs';
import { createScriptUpdate } from './script-update.mjs';

// Called only by the native branch of the shared userscript.
export function startAndroid(window, nativeClass) {
  const call = (method, ...args) => nativeClass.call(method, ...args);
  function supportsCloud() {
    try { return call('supportsToolboxCloud') === true; }
    catch { return false; }
  }
  const ball = {
    enabled: () => call('isHidden') === true,
    set: value => call('setHidden', value) === true,
    status: () => call('ballStatus') || '',
  };
  const ledgerStore = {
    async list(account) {
      const data = call('ledgerList', String(account));
      if (typeof data !== 'string') throw new Error('本机账本读取失败');
      return JSON.parse(data);
    },
    async put(row) {
      if (call('ledgerPut', JSON.stringify(row)) !== true) throw new Error('本机账本保存失败');
    },
  };

  if (!window.queueMicrotask) window.queueMicrotask = queueMicrotask;
  if (!Object.hasOwn) Object.defineProperty(Object, 'hasOwn', { value: (target, key) => Object.prototype.hasOwnProperty.call(target, key), configurable: true, writable: true });
  if (!Array.prototype.at) Object.defineProperty(Array.prototype, 'at', { value(index) {
    const position = Math.trunc(Number(index) || 0);
    const resolved = position < 0 ? this.length + position : position;
    return resolved >= 0 && resolved < this.length ? this[resolved] : undefined;
  }, configurable: true, writable: true });

  boot(window, {
    installCloud: supportsCloud() ? installRemoteCloud : null,
    battleTransport: runtime => createNativeBattleTransport(runtime, call),
    earlyPanel: true,
    ledgerStore,
    ready(win) {
      const classes = win.Laya?.ClassUtils?._classMap;
      return Boolean(win.Laya?.stage && win.GameContext && win.GameEventDispatcher?.I?.()
        && (classes?.ModeScene || classes?.HallScene));
    },
    mountPanel(win, settings, services) {
      return mountOverlayHost(win, settings, services, ball, createScriptUpdate(win, call), call);
    },
    panelReady: () => Boolean(window.Laya?.stage && window.Laya?.Sprite && window.Laya?.Text),
  });
}
