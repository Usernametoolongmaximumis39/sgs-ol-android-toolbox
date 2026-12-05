import { boot } from './boot.mjs';
import { mountPanel } from './panel.mjs';
import { startAndroid } from '../android/src/index.mjs';

if (typeof globalThis.conchConfig?.getOS === 'function' && globalThis.conchConfig.getOS() === 'Conch-android'
    && typeof globalThis.PlatformClass?.createClass === 'function') {
  startAndroid(window, globalThis.PlatformClass.createClass('tools.sgsol.channel4399.ToolboxBridge'));
} else if (window.location?.protocol === 'https:' && /(^|\.)sanguosha\.com$/i.test(window.location.hostname)
    && window.location.pathname.startsWith('/220/miniGame/')) {
  boot(window, { mountPanel, panelReady: () => Boolean(window.document.body) });
}
