import { ResourceScope } from '../../shared/core/resources.js';
import { createPluginNative } from '../../shared/core/plugin-native.js';
import { read } from '../../shared/shared/safe-read.js';
import { isNativePokerTable } from '../../shared/shared/poker-table-mode.js';
import { deviceLogin } from '../../shared/plugins/poker-lobby/live/cloud-device.js';
import { cloudCall, openCloudTable } from '../../shared/plugins/poker-lobby/live/cloud-records.js';
import { recordedTurn } from '../../shared/plugins/poker-lobby/live/model-view.js';
import { createTableObserver, readPokerAccount } from './table.mjs';
import { createDelivery } from './delivery.mjs';
import { createCloudFetch } from './network.mjs';
import { createHint } from './hint.mjs';
import { createAdvice } from './advice.mjs';
import { createSeries, validPlan } from './series.mjs';
import { createPokerLobby } from './lobby.mjs';
import { createPilot } from './pilot.mjs';

function context(runtime, scope, fetch) {
  const { window: win, adapter } = runtime;
  const login = () => read(() => runtime.classes.DailySignWindow.prototype.loginMgr);
  // Keep the session's transport private. Never replace the game's fetch.
  const window = { fetch, Laya: win.Laya, conchConfig: win.conchConfig, navigator: win.navigator,
    crypto: win.crypto, indexedDB: read(() => win.indexedDB), localStorage: read(() => win.localStorage),
    addEventListener: win.addEventListener?.bind(win), removeEventListener: win.removeEventListener?.bind(win) };
  const game = { ...adapter, getScene: runtime.scene,
    getClass: name => name === 'LoginManager' && login() || adapter.getClass?.(name),
    getServerProxy: () => login()?.proxy || runtime.fallbackServerProxy?.() || adapter.getServerProxy?.() };
  const ctx = { window, scope, game };
  ctx.native = { manager: createPluginNative(ctx).manager, account: () => ({ id: readPokerAccount(runtime) }) };
  return ctx;
}

function blocked(s) {
  if (s.pending || s.access === 'pending_settlement') return '上一局尚待核实，请稍后刷新。';
  if (s.current) return '已有云端对局进行中，请先完成该局。';
  if (s.access === 'record_due') return '等待补交录像，请保持在线。';
  if (s.access === 'exhausted') return '云端额度已用完。';
  if (s.access === 'capacity') return '暂时没有空闲名额，请稍后重试。';
  if (s.access !== 'ok' || s.inferenceReady === false) return '云端推理暂不可用，请稍后重试。';
  return '';
}

export function installPokerCloud(runtime, {
  fetch = createCloudFetch(runtime), login = deviceLogin, render = createHint(runtime),
  createLobby = createPokerLobby, pilot = createPilot,
} = {}) {
  const listeners = new Set();
  let state = fetch ? { phase: 'off' } : { phase: 'unsupported', status: '请用新版修改器重新制作 APK。' };
  let session;
  function publish(fields) {
    state = { ...state, ...fields };
    for (const listener of listeners) listener({ ...state });
  }
  function disconnect(status) {
    const old = session;
    old?.disposeSeries();
    session = null;
    old?.scope.dispose();
    state = { phase: 'off' };
    publish({ status });
  }
  runtime.cleanup(() => { listeners.clear(); disconnect(); });

  function connect() {
    const account = readPokerAccount(runtime);
    if (!account || isNativePokerTable(runtime.scene())) return publish({ status: '请登录游戏并返回大厅后连接。' });
    const scope = new ResourceScope();
    const ctx = context(runtime, scope, fetch);
    let token, channel, delivery, observer, round, series;
    const valid = () => !scope.closed && readPokerAccount(runtime) === account;
    const note = status => { if (valid()) publish({ status }); };
    const film = value => { if (valid()) publish({ film: value }); };
    const quota = value => { if (valid()) publish({ quota: value }); };
    function stopObserver() {
      const old = observer;
      observer = null;
      round?.advice?.clear();
      round?.pilot?.dispose();
      if (round?.auto) render(null);
      round = null;
      old?.dispose();
    }
    scope.add(stopObserver);

    function watch() {
      observer = createTableObserver(runtime, { onOpen, onEvent, onClose,
        ...(series && { automatic: match => round?.match === match && series?.controls(match) === true }),
      });
      observer.sync();
    }
    function finishSeries(status, stats) {
      series = null;
      if (!round) stopObserver();
      else {
        round.pilot?.dispose();
        round.notice = status;
        if (!round.ended && !round.closing) {
          const current = round;
          render({ title:'连打已停止，请手动操作' });
          scope.timeout(() => { if (round === current) render(null); }, 4000);
        } else render(null);
      }
      const phase = !round ? 'idle' : (round.ended || round.closing) ? 'settling' : 'playing';
      if (valid()) publish({ automatic:false, stopAfter:false, series:stats, status, phase });
    }
    function beginSeries(plan) {
      if (!validPlan(plan) || series || round || !delivery || !valid()) return;
      if (isNativePokerTable(runtime.scene())) return note('请回到三国斗地主大厅再开始连打。');
      try {
        series = createSeries({ runtime, ctx, token, delivery, createLobby, valid, channel, account,
          plan, watch, publish, done:finishSeries });
        return series.start();
      } catch { series?.stop('匹配入口不可用，请确认已进入三国斗地主大厅。'); }
    }
    function showAuto() {
      if (!series || !round?.auto || round.ended || round.closing) return;
      const number = state.series.games + 1;
      const label = state.stopAfter ? '本局后停' : '连打 ' + number + (state.series.limit ? '/' + state.series.limit : '') + ' 局';
      const active = series;
      render({ title: label, takeover: () => active.stop('已转手动，后续不再自动匹配。') });
    }
    function onOpen(match, origin, controls) {
      if (!valid() || String(match.account) !== account || round) return;
      const auto = series;
      if (auto) {
        if (!auto.claim(match)) return;
        if (!controls?.supported()) return auto.stop('当前客户端不支持牌桌操作，请手动继续。');
      } else if (state.phase !== 'armed') return;
      const target = round = { match, auto, seat: match.selfSeat };
      const current = () => valid() && round === target && (!target.closing || target.settled);
      const send = async (name, args, signal, fresh) => {
        const value = await cloudCall(ctx, token, name, args, signal || scope.signal,
          false, () => current() && (!fresh || fresh()));
        if (auto && name === 'begin' && value?.id && value.seq === 0 && current() && auto.controls(match)) {
          auto.admitted();
          target.admitted = true;
          target.pilot?.update(observer.view());
        }
        return value;
      };
      const metrics = () => target.pilot?.metrics() || { taking:false, plays:0, total:0, concealedPasses:0, recoveries:0 };
      const notify = message => {
        if (!current()) return;
        target.notice = message;
        if (auto && series === auto) auto.stop(message);
        else note(message);
      };
      const wallet = auto ? {
        get coinOwnCnt() { return auto.beans() ?? origin?.coinOwnCnt; },
        get adManager() { return origin?.adManager; },
      } : origin;
      target.cloud = openCloudTable(ctx, match, wallet, channel, send, current, metrics, notify, delivery, true,
        note, auto ? state.series.scheme : undefined);
      if (!target.cloud) return onClose('invalid');
      if (auto) {
        target.pilot = pilot({ ctx, controls, cloud:target.cloud, current:() => current() && auto.controls(match),
          notify:note, stop:reason => auto.stop(reason) });
        publish({ phase:'playing', status:'已入桌，正在确认云端对局…' });
        showAuto();
        return;
      }
      target.advice = createAdvice(observer, target.cloud, current, render);
      publish({ phase: 'playing', status: '已接入本局。请手动操作，结算后保持在线以补交录像。' });
    }
    function onEvent(type, data, view) {
      if (!valid() || !round?.cloud || round.closing) return;
      const input = type === 'turn' && data.seat === round.seat && view ? recordedTurn(view, data) : null;
      round.cloud.event(type, data, input);
      if (type === 'end') {
        round.ended = true;
        if (data.settled && data.player?.seat === round.seat && [0,1].includes(data.player.result) &&
            Number.isSafeInteger(data.player.beans)) round.settled = true;
        round.pilot?.dispose();
        round.advice?.clear();
        if (round.auto) render(null);
        series?.end(data);
        return;
      }
      if (type === 'manual-operation') return series?.stop('已检测到手动操作，连打已停止。');
      if (type === 'trustee' && data.seat === round.seat && data.enabled) series?.stop('已检测到原生托管，连打已停止。');
      if (round.admitted) round.pilot?.update(view, type, data);
      if (type === 'prompt-expired') round.advice?.clear();
      else round.advice?.update(view);
    }
    async function onClose() {
      const last = round;
      if (!last || last.closing || !valid()) return;
      const point = last.cloud?.checkpoint();
      last.closing = true;
      last.advice?.clear();
      last.pilot?.dispose();
      if (last.auto) render(null);
      publish({ phase: 'settling', status: '正在核对本局结算…' });
      let accepted = false;
      try {
        // An interrupted table must not keep retrying begin or waiting in the queue.
        if (last.settled) accepted = await last.cloud?.flush();
        if (!last.settled && point && valid()) await cloudCall(ctx, token, 'suspend', [point.id], scope.signal, false, valid);
      } catch { last.notice = '结算待核实，请稍后刷新。'; }
      if (!valid() || round !== last) return;
      stopObserver();
      delivery.wake();
      if (series && series === last.auto) {
        try { series.after(last.match, accepted); }
        catch { series?.stop('回到大厅失败，已停止连打。'); }
        return;
      }
      publish({ phase: 'idle', status: last.notice || (last.settled
        ? '本局已结束。请保持在线，下一局需重新启用。' : '对局同步中断，已停止建议。请核对结算状态。') });
    }

    async function check(arm) {
      const acceptedCredit = arm && state.credit;
      publish({ phase: 'checking', status: '正在核对账号与额度…' });
      try {
        const s = await cloudCall(ctx, token, 'status', [], scope.signal, true, valid);
        if (!valid()) return;
        if (s.self !== account.padStart(10, '0') || !['official','4399','baidu'].includes(s.channel) ||
            channel && channel !== s.channel) return disconnect('云端账号或渠道不匹配，请核对后重连。');
        channel = s.channel;
        if (Number.isSafeInteger(s.quota)) quota(s.quota);
        if (!delivery) delivery = createDelivery(ctx, token, account, channel, valid, film, film, quota);
        if (!arm || s.pending || s.access === 'record_due') void delivery.sync();
        const reason = s.updateRequired ? '请更新工具箱后再使用云端推理。' : blocked(s);
        const credit = s.billing === 'one_game';
        const idle = status => publish({ phase: 'idle', status, credit: !reason && credit });
        if (reason) return idle(reason);
        if (credit && !acceptedCredit) return idle('本局可先用后付，会产生额度欠款。');
        if (!arm) return idle('请选择单局建议或自动连打。');
        if (isNativePokerTable(runtime.scene())) return idle('本局已开始，请返回大厅再启用。');
        publish({ phase: 'armed', credit: false, series:undefined, status: '请手动匹配三国斗地主，建议仅在下一局生效。' });
        watch();
      } catch (error) {
        if (valid()) disconnect(error?.message?.startsWith('请') ? error.message : '云端暂不可用，请重新连接。');
      }
    }
    async function pair() {
      publish({ phase: 'pairing', status: '正在申请配对…' });
      const timer = scope.timeout(() => disconnect('配对超时，请重新连接。'), 125000);
      try {
        token = await login(ctx, account, scope.signal, valid, prompt => note(prompt.status));
        clearTimeout(timer);
        if (valid() && token) await check(false);
      } catch (error) {
        if (valid()) disconnect(error?.code || error?.message?.startsWith('请') ? error.message : '配对未完成，请重新连接。');
      }
    }
    session = { scope, check, beginSeries, disposeSeries: () => series?.dispose(),
      stopSeries: () => series?.stop('已停止连打，请手动操作。'), afterThis: () => series?.afterThis(), cancel() {
      stopObserver();
      publish({ phase: 'idle', status: '已取消，下一局不会发送牌桌数据。' });
    } };
    scope.interval(() => {
      if (!valid()) return disconnect('账号或登录状态已变更，请重新连接。');
      try {
        series?.tick();
        if (!observer || round?.closing) return;
        observer.sync();
        if (round?.advice && !round.closing) round.advice.update(observer.view());
        if (series && round?.auto && !round.closing && !round.ended) {
          if (round.admitted) round.pilot.update(observer.view());
          showAuto();
        }
      } catch { disconnect('读取牌桌失败，已断开云端。'); }
    }, 250);
    scope.timeout(() => disconnect('云端会话已到期，请重新连接。'), 23 * 3600000);
    return pair();
  }

  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    snapshot: () => ({ ...state, supportsSeries: true }),
    action(key, value) {
      if (runtime.scope.closed || !fetch) return;
      if (key === 'connect' && !session) return connect();
      if (!session) return;
      if (key === 'series' && state.phase === 'idle') return session.beginSeries(value);
      if (key === 'stopSeries') return session.stopSeries();
      if (key === 'afterThis' && ['playing','settling'].includes(state.phase)) return session.afterThis();
      if (key === 'disconnect') return disconnect('已断开。待核验录像将在下次连接后继续补交。');
      if (key === 'cancel' && state.phase === 'armed') return session.cancel();
      if (state.phase === 'idle' && (key === 'arm' || key === 'refresh')) return session.check(key === 'arm');
    },
  };
}
