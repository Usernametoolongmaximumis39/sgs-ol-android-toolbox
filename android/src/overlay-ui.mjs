import { mountPanel } from '../../userscript/panel.mjs';
import { hitRect } from '../../userscript/ui/geometry.mjs';
import { CARDS } from '@toolbox/src/plugins/recharge/legacy-cards.js';
import { createAndroidRecordingCloud } from './recording-ui.mjs';

const bridge = window.SgsAndroidToolbox;
const sendPacket = packet => bridge.send(JSON.stringify(packet));
const recording = createAndroidRecordingCloud(window, bridge, sendPacket);
let state = {};
let values = {};
let view = { mode: 'collapsed', category: 'battle' };
let frame = 0;
let lastHit = '';
const settingsListeners = new Set();

// The published 0.1.23 host still describes manual imports as restart-only.
const manualUpdateNotices = new Map([
  ['已导入，重启游戏后生效', '已导入签名脚本，正在检查可用版本'],
  ['已清除手动更新，重启后使用 GitHub 版本', '已清除手动更新，正在检查 GitHub 版本'],
  ['已恢复内置脚本，重启后生效', '已清除手动更新，正在检查可用版本'],
]);

function send(type, key, value) { sendPacket({ type, key, value }); }

const settings = {
  get: key => values[key],
  enabled: key => values[key] === true,
  listen(listener) { settingsListeners.add(listener); return () => settingsListeners.delete(listener); },
  set(key, value) { send('setting', key, value); },
};

function makeSubscription(key, initial) {
  const listeners = new Set();
  return {
    snapshot: () => state[key] ?? initial,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    changed() { for (const listener of listeners) listener(state[key] ?? initial); },
  };
}

const rewards = { ...makeSubscription('rewards', { accountReady: false, config: {} }), setOption: (key, value) => send('reward', key, value) };
const legacyCards = {
  ...makeSubscription('legacyCards', { cards: [2, 3].map(type => ({ ...CARDS[type], type, remind: false })) }),
  select: type => send('card', type),
  setReminder: type => send('reminder', type),
};
const appearance = {
  snapshot: () => state.appearance ?? {},
  open(key) { send('appearance', key); return false; },
  toggleDynamic: () => send('dynamic'),
  restore: () => send('restoreAppearance'),
  cross: {
    snapshot: () => state.appearance?.overseas ?? {},
    open(source, slot) { send('crossOpen', source, slot); return Promise.resolve(state.appearance?.overseas?.picker ?? { loading: true, rows: [] }); },
    search(query) { send('crossSearch', query); return Promise.resolve(state.appearance?.overseas?.picker ?? { loading: true, rows: [] }); },
    choose(entry) { send('crossChoose', entry); return Promise.resolve(false); },
    close() { send('crossClose'); },
  },
};
const ledger = { ...makeSubscription('ledger'), summary: () => state.ledger, view: () => state.ledgerDetails,
  available: () => state.cloudLedger, uploadLedger: recording.uploadLedger };
const matches = { ...makeSubscription('matches'), view: () => state.matches,
  available: () => state.cloudMatches, uploadVerifiedMatches: recording.uploadVerifiedMatches,
  contributionAvailable: () => state.matches?.contributionAvailable === true,
  openContribution: () => send('battleContribution'),
  openContributionLookup: () => send('battleLookup') };
let panel;
function refreshStatus() {
  panel?.status(state.notice || (view.category === 'purify' ? state.ballStatus : '') || '');
}
const channel = {
  supports4399Ball: typeof bridge.supports4399Ball !== 'function' || bridge.supports4399Ball() === true,
  choose: () => send('chooseUpdate'),
  reset: () => send('resetUpdate'),
  viewChanged(mode, category) {
    if (view.mode !== mode || view.category !== category) {
      view = { mode, category };
      refreshStatus();
      sendPacket({ type: 'view', ...view });
    }
    queueHit();
  },
  layoutChanged: queueHit,
};

const pokerCloud = {
  ...makeSubscription('pokerCloud', { phase: 'loading', status: '等待游戏就绪。若已登录，请在「我的 → 设置」中确认脚本达到 1.0.8。' }),
  action: (key, value) => send('pokerCloud', key, value),
};
panel = mountPanel(window, settings, { rewards, legacyCards, appearance, ledger, matches, channel, pokerCloud, cloud: recording.cloud });
const shell = document.getElementById('sgsol-toolbox-remake-test').shadowRoot;
const orbRig = shell.querySelector('.orb-rig');

let sliding = false;
function queueHit() {
  if (frame) return;
  frame = window.requestAnimationFrame(() => {
    frame = 0;
    const { innerWidth, innerHeight } = window;
    const { rect, expanded, dock } = panel.hitRegion();
    const hit = [innerWidth, innerHeight, ...hitRect(rect, innerWidth, innerHeight), expanded, dock];
    const signature = JSON.stringify(hit);
    if (lastHit !== signature) { lastHit = signature; bridge.hit(...hit); }
    if (sliding) queueHit();
  });
}

const observer = new MutationObserver(queueHit);
for (const node of [orbRig, shell.querySelector('.orb'), shell.querySelector('.dock')]) {
  observer.observe(node, { attributes: true, attributeFilter: ['style', 'class'] });
}
window.addEventListener('resize', queueHit);
// The rig glides to the edge after a drag. Events from .orb bubble here too.
function trackSlide(event) {
  if (event.target !== orbRig || event.propertyName !== 'transform') return;
  sliding = event.type === 'transitionstart';
  queueHit();
}
const slideEvents = ['transitionstart', 'transitionend', 'transitioncancel'];
for (const type of slideEvents) orbRig.addEventListener(type, trackSlide);

// Called by ToolboxUi.java.
window.__sgsolOutsideTouch = panel.dismissOutside;
window.__sgsolBack = panel.back;
window.__sgsolSetInsets = (left, top, right, bottom, keyboard) => panel.setInsets({ left, top, right, bottom, keyboard });

// The game may consume keyboard insets before the WebView sees them, so ask again once it settles.
let layoutTimers = [];
function cancelLayoutTimers() { for (const timer of layoutTimers) window.clearTimeout(timer); }
function refreshLayout() {
  cancelLayoutTimers();
  layoutTimers = [400, 900].map(delay => window.setTimeout(() => bridge.refreshLayout?.(), delay));
}
shell.addEventListener('focusin', refreshLayout);
shell.addEventListener('focusout', refreshLayout);
window.__sgsolReceiveToolboxState = raw => {
  const data = JSON.parse(raw);
  if (data.type === 'open') { panel.open(); return; }
  if (data.type === 'close') { panel.close(); return; }
  if (data.type === 'cloud' || data.type === 'cloudChunk') { recording.receive(data); return; }
  if (data.type !== 'state') return;
  const oldValues = values, previous = state;
  state = data;
  recording.account(data.cloudAccount);
  values = data.settings;
  for (const [key, value] of Object.entries(values)) if (oldValues[key] !== value) {
    for (const notify of settingsListeners) notify(key, value);
  }
  refreshStatus();
  panel.live(data.compact ? data.pokerLive === true : data.pokerCloud?.automatic === true);
  if (data.compact) return;
  for (const [key, service] of [['rewards', rewards], ['legacyCards', legacyCards], ['pokerCloud', pokerCloud]]) {
    if (JSON.stringify(previous[key]) !== JSON.stringify(data[key])) service.changed();
  }
  if (view.mode === 'panel' && view.category === 'records') { ledger.changed(); matches.changed(); }
  channel.showUpdateStatus([manualUpdateNotices.get(data.updateStatus) || data.updateStatus,
    '自动检查已开启，前台每 5 分钟检查一次'].filter(Boolean).join('。'));
};
window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  observer.disconnect();
  window.removeEventListener('resize', queueHit);
  for (const type of slideEvents) orbRig.removeEventListener(type, trackSlide);
  cancelLayoutTimers();
  if (frame) window.cancelAnimationFrame(frame);
  panel.dispose();
  for (const name of ['__sgsolReceiveToolboxState', '__sgsolOutsideTouch', '__sgsolBack', '__sgsolSetInsets']) delete window[name];
});
queueHit();
send('ready', 'preview-v1');
