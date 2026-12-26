import { ResourceScope } from '../../shared/core/resources.js';
import { findNativeListenerOwner } from '../../shared/shared/native-manager.js';
import { isNativeNodeMounted } from '../../shared/shared/native-tree.js';
import { isNativePokerTable } from '../../shared/shared/poker-table-mode.js';
import { read } from '../../shared/shared/safe-read.js';
import { readPokerAccount } from './table.mjs';

const MODE = 175, SECTION = 2, MATCH = 20546, SIT = 20504;
const finish = new Set(['cancelled', 'failed', 'returned']);
const isLobby = scene => !scene?.destroyed && scene?.visible !== false &&
  (scene?.SceneName || scene?.sceneName || scene?.name) === 'PokerDdzScene';
const login = runtime => read(() => runtime.classes.DailySignWindow.prototype.loginMgr);
const server = runtime => login(runtime)?.proxy || runtime.fallbackServerProxy?.();
const roomOf = (runtime, proxy) => read(() => runtime.classes.TableScene.prototype.rc)
  || runtime.scene()?.rc || findNativeListenerOwner(proxy, ['ClientTableinfoRep', 'GsCModifyUserseatNtf'],
    owner => read(() => owner.TabbleSeatInfos));
const windowManager = runtime => findNativeListenerOwner(runtime.scene()?.ged || runtime.dispatcher,
  ['OPEN_WINDOW', 'HIDE_WINDOW'], owner => typeof owner?.GetWindowData === 'function');
const mounted = (runtime, node) => isNativeNodeMounted(node, runtime.window.Laya?.stage, 64, true);
const enabled = (runtime, node) => mounted(runtime, node) && node.enabled !== false && !node.disabled &&
  !node.gray && node.mouseEnabled !== false && node.scaleX !== 0 && node.scaleY !== 0;

// Mirror PokerDdzScene's SelfBeanCount. The separately displayed ticket and
// free-bean entitlement are not spendable here. Missing data is not a zero.
export function readPokerBeans(runtime, manager = runtime.scene()?.adManager) {
  return read(() => {
    if (!manager || manager.proxy !== server(runtime)) return;
    const goods = findNativeListenerOwner(manager.proxy, ['DbsCcMovegoodsRep', 20816],
      obj => typeof obj?.GetGoodsNumByFourID === 'function' && !obj.destroyed);
    const amount = goods?.GetGoodsNumByFourID(90201);
    const debt = manager.DdzData?.debtBean ?? 0;
    if (Number.isSafeInteger(amount) && amount >= 0 && Number.isSafeInteger(debt) && debt >= 0)
      return Math.max(0, amount - debt);
  });
}

function sameMode(game) {
  return game?.GetModeType?.() === MODE && game.GetGroupID?.() === SECTION &&
    !game.IsAgainGame && !game.IsViewerOrReplay?.();
}

function listen(scope, proxy, id, name, fn) {
  const receive = packet => read(() => {
    const data = packet?.Protocol;
    if (scope.closed || !data || packet.isSend || data.isSend || data.Id != null && data.Id !== id) return;
    fn(data);
  });
  if (typeof proxy.AddEventListener === 'function' && typeof proxy.RemoveEventListener === 'function') {
    proxy.AddEventListener(id, scope, receive);
    scope.add(() => proxy.RemoveEventListener(id, scope, receive));
  } else {
    proxy.on(name, scope, receive);
    scope.add(() => proxy.off(name, scope, receive));
  }
}

// One attempt per object. The caller owns the admission, timeouts and the
// server settlement. Only an acknowledged assignment may claim a native game.
export function createPokerLobby(runtime, account) {
  const scope = new ResourceScope();
  const detach = runtime.scope.add(() => scope.dispose());
  let phase = 'idle', status = '', scene, proxy, connection, manager, room, table, seat, tableId;
  let issued = false, stopping = false, cancelled = false, resultClosed = false;
  const set = (value, text) => { phase = value; status = text; };
  function fail(text) {
    if (!finish.has(phase)) set('failed', text);
    return false;
  }
  function connected(p) {
    return !!p && !scope.closed && !runtime.scope.closed && p === server(runtime) &&
      Number.isSafeInteger(p.ConnId) && p.ConnId > 0 && p.ConnectedSucess1 === true && !p.IsOffline &&
      !!account && readPokerAccount(runtime) === account && !login(runtime)?.IsAccountLoggingOut;
  }
  const same = () => connected(proxy) && proxy.ConnId === connection && roomOf(runtime, proxy) === room &&
    manager.proxy === proxy && !room.IsReconnected && !room.IsViewer;
  const beans = () => read(() => connected(proxy || server(runtime))
    ? readPokerBeans(runtime, manager || runtime.scene()?.adManager) : undefined);

  function reason() {
    const lobby = runtime.scene(), game = runtime.game, p = server(runtime);
    if (!connected(p)) return '账号或连接已变化，请重新登录。';
    if (!isLobby(lobby)) return '请先进入三国斗地主大厅。';
    if (scene && (scene !== lobby || lobby.adManager !== manager || !same())) return '本次等待的大厅或连接已变化。';
    const activity = lobby.adManager, rc = roomOf(runtime, p), ui = lobby.mainUI;
    if (!sameMode(game) || activity?.TypeID !== MODE || activity.Section !== SECTION || activity.proxy !== p ||
        !rc || rc.proxy !== p || rc.IsViewer || rc.IsReconnected) return '请确认三国斗地主初级场已就绪。';
    if (lobby.initialized === false || !mounted(runtime, lobby) || !mounted(runtime, ui) || !activity.PokerDDZData ||
        typeof ui.onStartGameClick !== 'function' || typeof lobby.onTrueMkReq !== 'function' ||
        typeof lobby.cancelMatchBtnCallBack !== 'function') return '等待原生匹配入口就绪。';
    if (rc.CanSendEnterPage !== true || rc.TableId !== 0 || rc.IsGameStart || activity.IsMatching ||
        lobby.isMatching || lobby.matchSuccess || lobby.againGameRetryCount || lobby.timeUI?.visible)
      return '已有匹配或牌局，请先处理原生界面。';
    const windows = windowManager(runtime);
    if (!windows || windows.HasWindowInScene !== false || windows.modalWinsOpeningList?.length)
      return '请先关闭大厅弹窗。';
    if (lobby.hasReputationPunish || lobby.tmManager?.CanStart === false || lobby.tmManager?.IsSelfLeader === false ||
        ui.isInShowJinSaiTime || ui.punishTimeNum > 0) return '暂时无法匹配，请检查禁赛或组队状态。';
    if (!enabled(runtime, ui.StartBtn) || game.GetModeVO?.()?.IsOpenTime === false) return '当前场次尚未开放。';
    const balance = beans();
    if (balance == null) return '未能核对可用欢乐豆。';
    if (balance <= 0) return '欢乐豆不足，请手动处理。';
    // The cloud reservation may finish long after the first readiness check.
    scene = lobby;
    proxy = p;
    connection = p.ConnId;
    manager = activity;
    room = rc;
    return '';
  }

  function matched(data) {
    if (!same() || data.model !== MODE || finish.has(phase)) return;
    if (data.opType === 1 && phase === 'starting' && issued) {
      if (data.result !== 1) return fail('原生匹配被拒绝，请检查大厅提示。');
      set('queued', stopping ? '等待取消匹配。' : '正在匹配…');
    } else if (data.opType === 2 && phase === 'queued') {
      if (data.result === 1000) set('cancelled', '已取消匹配。');
      else fail('无法确认取消匹配，请检查牌桌并手动操作。');
    }
  }
  function seated(data) {
    if (!same() || !issued || !['starting', 'queued', 'seated'].includes(phase)) return;
    if (phase === 'starting' || stopping || cancelled || data.Result !== 1 || data.IsViewer ||
        data.RealModel !== MODE || data.GroupID !== SECTION || !Number.isSafeInteger(data.TableID) ||
        data.TableID < 217500001 || data.TableID > 217599999 || ![0, 1, 2].includes(data.SeatID) ||
        tableId && (data.TableID !== tableId || data.SeatID !== seat)) return fail('未能确认本轮入座，请手动操作。');
    tableId = data.TableID;
    seat = data.SeatID;
    set('seated', '已入座，等待开局。');
  }
  function start() {
    if (phase !== 'idle' || scope.closed) return false;
    try {
      const unavailable = reason();
      if (unavailable) return fail(unavailable);
      listen(scope, proxy, MATCH, 'ClientCmodelMkTblRep', matched);
      listen(scope, proxy, SIT, 'ClientSitdownRep', seated);
      // Allow the native reputation, opening hours and general pool checks to
      // run. A deferred confirmation belongs to the user and cannot arm us.
      scope.patch(scene, 'onTrueMkReq', original => function (...args) {
        if (this === scene && phase === 'starting' && !issued) issued = true;
        else fail('匹配已由原生界面接管。');
        return Reflect.apply(original, this, args);
      });
      scope.patch(scene, 'cancelMatchBtnCallBack', original => function (...args) {
        if (this === scene) stopping = cancelled = true;
        return Reflect.apply(original, this, args);
      });
      set('starting', '正在提交匹配。');
      scene.mainUI.onStartGameClick();
      if (!issued) return fail('未发起匹配，请手动处理大厅提示。');
      return phase !== 'failed';
    } catch { return fail('无法确认匹配请求，请检查原生界面。'); }
  }

  function claim(match) {
    if (phase !== 'seated' || stopping || cancelled || !read(() => same() && sameMode(runtime.game) &&
        match?.room === room && match.account === account && match.selfSeat === seat &&
        match.tableId === tableId && room.TableId === tableId && room.IsGameStart &&
        match.seats?.length === 3 && match.seats.some(s => s.id === seat && String(s.clientId) === account) &&
        runtime.scene()?.gameManager?.proxy === proxy && isNativePokerTable(runtime.scene())))
      return fail('牌桌与本次匹配不符，请手动操作。');
    table = runtime.scene();
    set('playing', '本局进行中。');
    return true;
  }
  function tryCancel() {
    if (cancelled || phase !== 'queued') return;
    if (runtime.scene() !== scene || room.TableId || room.IsGameStart || scene.matchSuccess)
      return fail('已进入牌桌，请手动操作。');
    const clock = scene.MatchTime, windows = windowManager(runtime);
    if (!manager.IsMatching || !scene.isMatching || manager.TypeID !== MODE || manager.Section !== SECTION ||
        !sameMode(runtime.game) || !clock || clock !== scene.timeUI || clock.inSuccessState ||
        clock !== windows?.LastWindow || !enabled(runtime, clock.opBtn) || typeof clock.onOpClick !== 'function' ||
        typeof clock.opClickCallBack !== 'function') return;
    cancelled = true;
    clock.onOpClick();
  }
  function cancel() {
    if (scope.closed || finish.has(phase)) return false;
    stopping = true;
    if (phase === 'idle') set('cancelled', '已停止匹配。');
    else if (phase !== 'starting' && phase !== 'queued') return fail('已停止连打，请手动操作。');
    else {
      status = '正在取消匹配。';
      view();
    }
    return phase !== 'failed';
  }

  function returnToLobby() {
    const current = runtime.scene();
    if (runtime.game.IsAgainGame) return fail('已选择再来一局，请手动操作。');
    if (isLobby(current)) {
      if (current.adManager !== manager || manager.IsMatching || current.isMatching || current.matchSuccess)
        return fail('大厅或匹配状态已变化，请手动操作。');
      // The scene becomes current before its entrance animation creates the
      // button. A fresh attempt immediately rechecks every readiness gate.
      if (!room.IsGameStart && room.TableId === 0 && room.CanSendEnterPage && sameMode(runtime.game) &&
          manager.TypeID === MODE && manager.Section === SECTION && current.initialized !== false &&
          mounted(runtime, current) && mounted(runtime, current.mainUI) && current.mainUI.StartBtn &&
          current.mainUI.StartBtn.scaleX !== 0 && current.mainUI.StartBtn.scaleY !== 0)
        set('returned', '已返回三国斗地主大厅。');
      return;
    }
    if (!current) return;
    if (current !== table || !isNativePokerTable(current) || !sameMode(runtime.game) ||
        room.TableId && room.TableId !== tableId) return fail('结算时牌桌已变化，请手动操作。');
    if (resultClosed || room.IsGameStart || !table.isNormalOver) return;
    const windows = windowManager(runtime), result = windows?.GetWindowData('ResultPokerWindow');
    if (!result || result !== windows.LastWindow || result.isClosing || !mounted(runtime, result) ||
        typeof result.LaterClose !== 'function') return;
    const data = result.gameResult;
    if (data?.GameModel !== 47 || data.ModeType !== MODE || data.GoupID !== SECTION ||
        data.TableID && data.TableID !== tableId || data.SelfResult?.SeatID !== seat ||
        data.SelfResult !== result.myResultData) return fail('结算信息不匹配，请手动返回大厅。');
    // The client binds the background click only after its result animation.
    const click = runtime.window.Laya.Event?.CLICK || 'click';
    const listeners = result.contentSprite?._events?.[click];
    if (!(Array.isArray(listeners) ? listeners : [listeners]).some(h => h?.caller === result && h.method === result.LaterClose)) return;
    resultClosed = true;
    result.LaterClose();
  }
  function leave() {
    if (phase !== 'playing' || scope.closed || stopping) return false;
    set('leaving', '正在返回三国斗地主大厅。');
    view();
    return phase !== 'failed';
  }
  function view() {
    let ready = false;
    try {
      if (phase === 'idle') { status = reason(); ready = !status; }
      else if (!finish.has(phase)) {
        if (!same()) fail('账号或连接已变化，请手动操作。');
        else if (stopping) tryCancel();
        else if (phase === 'leaving') returnToLobby();
        else if ((phase === 'starting' || phase === 'queued') && runtime.scene() !== scene)
          fail('已离开本次匹配大厅。');
      }
    } catch { fail('无法核对原生界面，请手动操作。'); }
    return { phase, status, ready, beans: beans(), tableId };
  }
  function dispose() { detach(); }
  return { view, start, cancel, claim, leave, beans, dispose };
}
