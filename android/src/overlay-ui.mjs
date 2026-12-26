import { mountPanel } from '../../userscript/panel.mjs';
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
};
const ledger = { ...makeSubscription('ledger'), summary: () => state.ledger, view: () => state.ledgerDetails,
  available: () => state.cloudLedger, uploadLedger: recording.uploadLedger };
const matches = { ...makeSubscription('matches'), view: () => state.matches,
  available: () => state.cloudMatches, uploadVerifiedMatches: recording.uploadVerifiedMatches,
  contributionAvailable: () => state.matches?.contributionAvailable === true,
  openContribution: () => send('battleContribution'),
  openContributionLookup: () => send('battleLookup') };
const channel = {
  supports4399Ball: typeof bridge.supports4399Ball !== 'function' || bridge.supports4399Ball() === true,
  choose: () => send('chooseUpdate'),
  reset: () => send('resetUpdate'),
  viewChanged(mode, category) {
    if (view.mode !== mode || view.category !== category) {
      view = { mode, category };
      sendPacket({ type: 'view', ...view });
    }
    queueHit();
  },
};

const pokerCloud = {
  ...makeSubscription('pokerCloud', { phase: 'loading', status: '等待游戏就绪。若已登录，请在「更新」中确认脚本达到 1.0.8。' }),
  action: (key, value) => send('pokerCloud', key, value),
};
const panel = mountPanel(window, settings, { rewards, legacyCards, appearance, ledger, matches, channel, pokerCloud, cloud: recording.cloud });
const shell = document.getElementById('sgsol-toolbox-remake-test').shadowRoot;
const orb = shell.querySelector('.orb');

function queueHit() {
  if (frame) return;
  frame = window.requestAnimationFrame(() => {
    frame = 0;
    const { left, top, right, bottom } = orb.getBoundingClientRect();
    const hit = [window.innerWidth, window.innerHeight, Math.floor(left), Math.floor(top),
      Math.ceil(right), Math.ceil(bottom), view.mode !== 'collapsed'];
    const signature = JSON.stringify(hit);
    if (lastHit !== signature) { lastHit = signature; bridge.hit(...hit); }
  });
}

new MutationObserver(queueHit).observe(shell.querySelector('.orb-rig'), { attributes: true, subtree: true, attributeFilter: ['style', 'class'] });
window.addEventListener('resize', queueHit);
orb.addEventListener('transitionend', queueHit);
window.__sgsolReceiveToolboxState = raw => {
  const data = JSON.parse(raw);
  if (data.type === 'open') { panel.open(); return; }
  if (data.type === 'close') { panel.close(); return; }
  if (data.type === 'cloud' || data.type === 'cloudChunk') { recording.receive(data); return; }
  if (data.type !== 'state') return;
  const oldValues = values;
  state = data;
  recording.account(data.cloudAccount);
  values = data.settings;
  for (const [key, value] of Object.entries(values)) if (oldValues[key] !== value) {
    for (const notify of settingsListeners) notify(key, value);
  }
  rewards.changed(); legacyCards.changed(); ledger.changed(); matches.changed();
  pokerCloud.changed();
  panel.status(data.notice || (view.category === 'purify' ? data.ballStatus : ''));
  channel.showUpdateStatus([manualUpdateNotices.get(data.updateStatus) || data.updateStatus,
    '自动检查已开启，前台每 5 分钟检查一次'].filter(Boolean).join('。'));
};
queueHit();
send('ready');
