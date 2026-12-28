import { nativeSeat } from '@toolbox/src/core/seat.js';
import { cardPacketWrappers } from '@toolbox/src/shared/card-packet-fields.js';
import { read } from '@toolbox/src/shared/safe-read.js';
import { isNativePokerTable } from '@toolbox/src/shared/poker-table-mode.js';
import { createJiyuDisplay } from '@toolbox/src/plugins/play-assist/jiyu.js';
import { createQuandaoDisplay } from '@toolbox/src/plugins/play-assist/quandao.js';
import { createWangmingshanDisplay } from '@toolbox/src/plugins/play-assist/wangmingshan.js';
import { bindCailianEquipment, createCailianDisplay } from '@toolbox/src/plugins/play-assist/sunhanhua.js';
import { createTianshuDisplay } from '@toolbox/src/plugins/play-assist/tianshu.js';
import { projectCardMessage } from './cards/packets.mjs';
import { createZhuohunDisplay } from './hero-assist/zhuohun.mjs';
import { createQuanyuDisplay } from './hero-assist/quanyu.mjs';
import { createXushaoAssist } from './hero-assist/xushao.mjs';
import { createRemakeNativeTheme } from './native-theme.mjs';

const messages = [
  'MsgGameTurnNtf', 'GsCGamephaseNtf', 'GsCUpdateHpNtf', 'GsCUpdateRoleDataExNtf',
  'MsgReconnectGame', 'MsgGameOver', 'MsgGameRoundNtf', 'GsCStartGameRep',
  'ClientLeavetableRep', 'ClientLoginRep',
];
const settings = new Set(['zhuohunAssist', 'quanyuAssist', 'xushaoAssist', 'jiyuAssist',
  'sunhanhuaAssist', 'wangmingshanAssist', 'quandaoCount', 'tianshuAssist']);

function packetReader(packet) {
  const sources = [packet];
  for (let i = 0; i < sources.length; i++) {
    for (const key of cardPacketWrappers) {
      const value = read(() => sources[i]?.[key]);
      if (value && typeof value === 'object' && sources.length < 12 && !sources.includes(value)) sources.push(value);
    }
  }
  return (...keys) => {
    for (const source of sources) for (const key of keys) {
      const value = read(() => source?.[key]);
      if (value != null) return value;
    }
  };
}

function hpMessage(get) {
  return {
    SeatID: get('SeatID', 'seatId', 'seat_id'),
    HP: get('HP', 'hp'),
    isMaxHp: get('isMaxHp', 'isChangeMax', 'is_max_hp', 'is_change_max'),
    isSync: get('isSync', 'is_sync'),
    isSend: get('isSend', 'IsSend', 'is_send'),
  };
}

function seatUIs(scene, self = scene?.SelfSeatUi) {
  const list = scene?.seatContainer?.seatUIs;
  return [...new Set([...(Array.isArray(list) ? list : []), self].filter(Boolean))];
}

function unavailable(scene, self, game, passive) {
  const seat = nativeSeat(self);
  return !scene || scene.destroyed || scene.visible === false || scene.isNormalOver
    || isNativePokerTable(scene) || !seat || self.destroyed || self.visible === false
    || seat.IsSelf === false || !passive && (seat.IsDead || seat.IsAiControl)
    || scene.IsViewer === true || scene.IsReplay === true || read(() => scene.IsViewerOrReplay()) === true
    || game?.IsViewer === true || game?.IsReplay === true || read(() => game.IsViewerOrReplay()) === true;
}

export function installHeroAssist(runtime) {
  const { window, scope } = runtime;
  const zhuohun = createZhuohunDisplay(window);
  const quanyu = createQuanyuDisplay(window);
  // The remake uses IsSeatState to lay out text inside the portrait.
  const jiyu = createJiyuDisplay({ getScene: runtime.scene }, seatUIs, { portraitState: true });
  const quandao = createQuandaoDisplay();
  const wangmingshan = createWangmingshanDisplay();
  const cailian = createCailianDisplay();
  const tianshu = createTianshuDisplay({
    window,
    scope,
    game: { getDispatcher: () => runtime.dispatcher },
    ui: { nativeTheme: createRemakeNativeTheme() },
    settings: {
      get: (key, fallback) => {
        const value = runtime.setting(key);
        return value === undefined ? fallback : value;
      },
      set: (key, value) => runtime.setSetting(key, value),
    },
  });
  const errors = new Map(), listeners = [];
  let scene, self, seat, endedScene, proxy, offFrame, resuming = false, releaseCailian;

  function report(name, error) {
    const message = String(error?.message ?? error);
    if (errors.get(name) !== message) window.console.error('[工具箱重制版] ' + name + '刷新失败', error);
    errors.set(name, message);
  }

  function safe(name, run, clear) {
    try { run(); }
    catch (error) { report(name, error); clear?.(); }
  }

  function clear() {
    zhuohun.clear();
    quanyu.clear();
    xushao.clear();
    jiyu.reset();
    jiyu.clear();
    quandao.clear();
    wangmingshan.clear();
    cailian.clear();
    tianshu.clear();
    releaseCailian?.();
    releaseCailian = undefined;
    resuming = false;
  }

  function permitted(current = runtime.scene(), passive = false) {
    return !scope.closed && current === scene && scene !== endedScene && scene?.SelfSeatUi === self && nativeSeat(self) === seat
      && !unavailable(scene, self, runtime.game, passive);
  }

  const canOperate = current => permitted(current) && read(() => runtime.game.CanOperationInGame()) !== false;
  const xushao = createXushaoAssist(runtime, () => runtime.enabled('xushaoAssist') && canOperate() ? scene : null,
    error => report('许劭辅助', error));

  function syncScene() {
    const next = runtime.scene(), nextSelf = next?.SelfSeatUi, nextSeat = nativeSeat(nextSelf);
    if (next === scene && nextSelf === self && nextSeat === seat) return;
    if (next !== scene && next !== endedScene) endedScene = undefined;
    offFrame?.();
    clear();
    scene = next; self = nextSelf; seat = nextSeat;
    if (!scene) { offFrame = null; return; }
    if (self) releaseCailian = bindCailianEquipment(scope, self, () => permitted() && runtime.enabled('sunhanhuaAssist'));
    const ged = scene.ged || runtime.dispatcher;
    const subscriptions = ['OPEN_WINDOW', 'OPENED_WINDOW', 'UPDATE_WINDOW', 'windowClosed']
      .map(type => runtime.on(ged, type, xushao.onWindow));
    subscriptions.push(runtime.on(ged, 'RESUM_KEY_FRAME_STATUS_UPDATE', frame => {
      if (!permitted(runtime.scene(), true)) return;
      safe('济宇辅助', () => {
        jiyu.restoreFrame(scene, frame);
        jiyu.update(scene, self, runtime.enabled('jiyuAssist'));
      }, jiyu.clear);
    }));
    offFrame = () => subscriptions.forEach(release => release());
  }

  function render() {
    safe('济宇辅助', () => jiyu.update(scene, self,
      permitted(scene, true) && runtime.enabled('jiyuAssist')), jiyu.clear);
    if (!permitted(scene)) {
      zhuohun.hide(); quanyu.hide(); xushao.clear();
      quandao.clear(); wangmingshan.clear(); cailian.clear(); tianshu.clear();
      return;
    }
    const seats = seatUIs(scene, self), operate = canOperate(scene);
    safe('魔张飞辅助', () => zhuohun.update(self, seats, runtime.enabled('zhuohunAssist') && operate), zhuohun.hide);
    safe('魔孙权辅助', () => {
      if (runtime.enabled('quanyuAssist')) {
        quanyu.update(scene, seats, () => permitted() && runtime.enabled('quanyuAssist'), canOperate);
      } else quanyu.hide();
    }, quanyu.hide);
    safe('许劭辅助', () => xushao.update(operate && runtime.enabled('xushaoAssist') ? scene : null), xushao.clear);
    safe('权道数量', () => quandao.update(self, runtime.enabled('quandaoCount') && operate), quandao.clear);
    safe('王明山辅助', () => wangmingshan.update(operate && runtime.enabled('wangmingshanAssist') ? self : null), wangmingshan.clear);
    safe('孙寒华辅助', () => cailian.update(operate && runtime.enabled('sunhanhuaAssist') ? self : null), cailian.clear);
    safe('天书辅助', () => tianshu.update(scene, self, runtime.enabled('tianshuAssist') && operate), tianshu.clear);
  }

  let renderFrame;
  function scheduleRender() {
    if (renderFrame != null) return;
    if (!window.requestAnimationFrame) { render(); return; }
    renderFrame = window.requestAnimationFrame(() => {
      renderFrame = undefined;
      if (!scope.closed) safe('武将辅助', () => { syncScene(); render(); }, clear);
    });
  }

  function consume(type, raw) {
    const get = packetReader(raw);
    if (get('isSend', 'IsSend', 'is_send')) return;
    syncScene();
    switch (type) {
      case 'MsgGameOver':
      case 'ClientLeavetableRep':
      case 'ClientLoginRep':
        endedScene = scene;
        clear();
        return;
      case 'MsgGameRoundNtf': {
        const passed = get('isPassed', 'is_passed');
        if (passed === true || passed == null && get('type') === 0) {
          endedScene = scene;
          clear();
        }
        return;
      }
      case 'GsCStartGameRep':
      case 'MsgReconnectGame':
        clear();
        endedScene = undefined;
        resuming = type === 'MsgReconnectGame';
        return;
    }
    const roleData = type === 'GsCUpdateRoleDataExNtf';
    if (!permitted(scene, roleData)) return;
    if (type === 'GsCUpdateHpNtf') {
      zhuohun.observe(hpMessage(get), self, seatUIs(scene, self));
    } else {
      const packet = projectCardMessage(type, raw);
      if (packet.isSend) return;
      if (roleData) {
        if (permitted(scene)) quanyu.observe(packet);
        jiyu.observe(packet);
        scheduleRender();
        return;
      }
      const id = packet.SeatID ?? get('curSeatId', 'cur_seat_id', 'seat_id');
      const resumed = resuming || packet.IsResume === true || get('is_resume') === true;
      if (type === 'MsgGameTurnNtf' && resumed) resuming = true;
      if (type === 'MsgGameTurnNtf' || packet.Round === 0 || resumed) {
        zhuohun.startTurn(seatUIs(scene, self), id, packet.TurnCnt, resumed, type === 'GsCGamephaseNtf');
        if (Number.isInteger(id) && id >= 0 && id < 255) resuming = false;
      }
    }
    scheduleRender();
  }

  function syncProxy() {
    const next = runtime.classes.DailySignWindow?.prototype?.loginMgr?.proxy || runtime.fallbackServerProxy?.();
    if (next === proxy) return;
    listeners.splice(0).forEach(off => off());
    if (proxy) clear();
    proxy = next;
    for (const type of messages) listeners.push(runtime.on(proxy, type, raw => {
      safe(type, () => consume(type, raw));
    }));
  }

  function refresh() {
    if (scope.closed) return;
    safe('武将辅助', () => { syncProxy(); syncScene(); render(); }, clear);
  }

  runtime.cleanup(clear);
  runtime.onSettings(key => { if (settings.has(key)) refresh(); });
  runtime.on(runtime.dispatcher, 'EXECUTE_SWITCH_SCENE', () => {
    clear();
    window.queueMicrotask(refresh);
  });
  runtime.on(window.Laya?.stage, window.Laya?.Event?.RESIZE ?? 'resize', refresh);
  const timer = window.setInterval(() => {
    if (renderFrame == null && !window.document?.hidden) refresh();
    else safe('武将辅助', syncProxy, clear);
  }, 150);
  runtime.cleanup(() => {
    window.clearInterval(timer);
    if (renderFrame != null) window.cancelAnimationFrame?.(renderFrame);
  });
  refresh();
}
