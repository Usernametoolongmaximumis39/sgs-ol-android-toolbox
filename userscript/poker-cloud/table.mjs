import { ResourceScope } from '../../shared/core/resources.js';
import { findNativeListenerOwner } from '../../shared/shared/native-manager.js';
import { isNativePokerTable } from '../../shared/shared/poker-table-mode.js';
import { read } from '../../shared/shared/safe-read.js';
import { createPokerTableState } from '../../shared/plugins/poker-lobby/live/table-state.js';
import { COMMAND, createPokerObservation, PROTOCOL } from '../../shared/plugins/poker-lobby/live/transport.js';
import { tableControls } from '../../shared/plugins/poker-lobby/live/model-autoplay.js';

const ids = new Set(Object.values(PROTOCOL));
const requests = new Set([...Object.values(COMMAND), 201036]); // Includes manual trustee changes.
const actions = { play: 'play', pass: 'pass', general: 'selectGeneral', 'general-preview': 'preselectGeneral',
  bid: 'bid', skill: 'activateSkill', 'skill-choice': 'submitSkillChoice' };
const plans = {
  general: ['general'], bid: ['choose'], play: ['play', 'pass', 'active', 'skill'],
  skill: ['choose', 'target', 'cancel', 'cards', 'give-card'],
};
const result = id => id === PROTOCOL.settlement || id === PROTOCOL.settlementPb;
const positiveId = value => {
  if (typeof value === 'string' && /^\d{1,20}$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
};
const viewer = target => target?.IsViewer || target?.IsReplay || target?.IsViewerOrReplay?.();
const login = runtime => runtime.classes.DailySignWindow?.prototype?.loginMgr;
const server = runtime => read(() => runtime.scene()?.gameManager?.proxy) || read(() => login(runtime)?.proxy)
  || read(() => runtime.fallbackServerProxy?.());
const roomOf = (runtime, proxy) => read(() => runtime.classes.TableScene?.prototype?.rc) || read(() => runtime.scene()?.rc)
  || findNativeListenerOwner(proxy, ['ClientTableinfoRep', 'GsCModifyUserseatNtf'], owner => read(() => owner.TabbleSeatInfos));

export function readPokerAccount(runtime) {
  return read(() => {
    const proxy = server(runtime);
    if (viewer(runtime.game) || viewer(runtime.scene()) || login(runtime)?.IsOnLine === false
        || proxy?.ConnectedSucess1 === false || proxy?.IsOffline === true) return '';
    const native = read(() => runtime.adapter?.getSelf?.()) || runtime.classes.UserData?.self || runtime.classes.UserData?.Self;
    const self = positiveId(native?.ClientId);
    const playing = positiveId(runtime.game?.CurrentPlayer?.ClientId);
    if (self && playing && self !== playing) return '';
    return String(self || playing || '');
  }) || '';
}

function roster(rows, byIndex = false) {
  if (!Array.isArray(rows)) return null;
  const seats = rows.map((row, index) => ({
    id: row?.SeatID ?? row?.SeatId ?? row?.SeatIndex ?? (byIndex ? index : undefined),
    clientId: !row?.IsViewer && positiveId(row?.ClientId ?? row?.ClientID ?? row?.PlayerInfo?.ClientId),
  })).filter(seat => seat.clientId).sort((a, b) => a.id - b.id);
  return seats.length === 3 && seats.every((seat, index) => seat.id === index) &&
    new Set(seats.map(seat => seat.clientId)).size === 3 ? seats : null;
}

function modeMatches(game, tableId, base = {}) {
  // Cloud verifies the native room number. Never reconstruct it from a short lobby label.
  if (!Number.isSafeInteger(tableId) || tableId < 217500001 || tableId > 217599999) return false;
  const mode = game?.GetModeType?.(), group = game?.GetGroupID?.();
  if (mode > 0 && mode !== 175 || group >= 0 && group !== 2
      || base.model_id && base.model_id !== 175 || base.sec_id && base.sec_id !== 2
      || base.table_id && Number(base.table_id) !== tableId) return false;
  return true;
}

function getSkill(runtime, id) {
  return read(() => {
    const PokerSkill = runtime.classes.PokerSkill || runtime.adapter?.getClass?.('PokerSkill');
    const skill = PokerSkill?.GetInstance?.(id, null, 0);
    if (skill instanceof PokerSkill && Number(skill.ID) === id) return skill;
  });
}

function listen(scope, target, type, callback) {
  if (!target?.on || !target?.off) return;
  target.on(type, scope, callback);
  scope.add(() => target.off(type, scope, callback));
}

// These are the same event names the remade proxy uses for numeric registration.
const names = new Map([
  ['decodeMsgGameStart', PROTOCOL.start], ['decodeMsgGameSnap', PROTOCOL.snapshot],
  ['decodeMsgBroadcastPlayCardShow', PROTOCOL.played], ['decodeMsgBroadcastMoveCard', PROTOCOL.move],
  ['decodeMsgBroadcastCardZoneType', PROTOCOL.zone], ['decodeMsgGameOverNtf', PROTOCOL.over],
  ['decodeMsgIdentitySyncResponse', PROTOCOL.roles], ['decodeSSyncUseSkill', PROTOCOL.skillUsed],
  ['decodeSNoticeOp', PROTOCOL.skillPrompt], ['decodeMsgRequestPlayCardNotify', PROTOCOL.turn],
  ['decodeMsgPlayCardResponse', PROTOCOL.playReply], ['decodeMsgOptionalGeneralsResponse', PROTOCOL.generalOptions],
  ['decodeMsgSelectGeneralResponse', PROTOCOL.generalReply], ['decodeMsgBroadcastGeneralNotify', PROTOCOL.generalResult],
  ['decodeMsgRequestGrabLandlordNotify', PROTOCOL.bidTurn], ['decodeMsgGrabLandlordResponse', PROTOCOL.bidReply],
  ['decodeMsgBroadcastGrabLandlord', PROTOCOL.bidResult], ['decodeMsgBroadcastGameMultiplier', PROTOCOL.multiplier],
  ['decodeMsgCurGamePhaseNtf', PROTOCOL.phase], ['decodeClientMsgCancelResp', PROTOCOL.passReply],
  ['decodeSSyncPlayerState', PROTOCOL.playerState], ['decodeClientUseSkillResp', PROTOCOL.skillUseReply],
  ['decodeSRespOpt', PROTOCOL.skillChoiceReply], ['decodeSyncGameData', PROTOCOL.rate],
  ['decodeSyncPlayerData', PROTOCOL.skillData], ['decodeSyncRoleUpdate', PROTOCOL.roleUpdate],
  ['decodeSyncGameSeat', PROTOCOL.seatSync], ['decodeMsgGameOver', PROTOCOL.settlementPb],
  ['MsgGameOver', PROTOCOL.settlement],
]);

function bindPackets(scope, proxy, receive) {
  if (proxy.AddEventListener && proxy.RemoveEventListener) {
    const numeric = new ResourceScope();
    try {
      for (const id of ids) {
        const listener = packet => receive(id, packet);
        proxy.AddEventListener(id, numeric, listener);
        numeric.add(() => proxy.RemoveEventListener(id, numeric, listener));
      }
      scope.add(() => numeric.dispose());
      return;
    } catch {
      numeric.dispose();
    }
  }
  if (typeof proxy.event === 'function') {
    // Preserve the game's receiver, arguments, return value and exceptions.
    // Some named Laya events omit Protocol.Id, even for known poker packets.
    scope.patch(proxy, 'event', original => function (type, packet, ...rest) {
      const id = read(() => packet?.Protocol?.Id) ?? names.get(type);
      if (ids.has(id)) receive(id, packet);
      return original.call(this, type, packet, ...rest);
    });
  } else {
    for (const [type, id] of names) listen(scope, proxy, type, packet => receive(id, packet));
  }
}

export function createTableObserver(runtime, { onOpen, onEvent, onClose, automatic } = {}) {
  const life = new ResourceScope();
  let proxy, bindings, deal, ticket, origin, opening;

  function close(reason) {
    const old = deal;
    deal = opening = ticket = null;
    if (!old) return;
    old.scope.dispose();
    read(() => onClose?.(reason));
  }

  function sameSession(current) {
    return !current.scope.closed && !life.closed && !runtime.scope.closed && proxy === server(runtime)
      && current.connection === proxy.ConnId && current.match.account === readPokerAccount(runtime);
  }

  function currentTable(current) {
    if (!current || current.ended || !sameSession(current)) return false;
    const { match, room } = current;
    const game = runtime.game;
    return isNativePokerTable(runtime.scene()) && roomOf(runtime, proxy) === room &&
      Number(room.TableId) === match.tableId && !room.IsReconnected && !room.IsViewer
      && modeMatches(game, match.tableId, current.base)
      && (game?.SelfSeatIndex == null || game.SelfSeatIndex === match.selfSeat);
  }

  function bindControls(current, consume) {
    if (typeof automatic !== 'function') return null;
    const { match, room, scope, state } = current;
    const source = proxy;
    let wrapped, outgoing, interrupted = false;
    const used = new Set();
    const active = () => read(() => deal === current && currentTable(current) && automatic(match) === true) === true;
    const supported = () => Boolean(wrapped && !scope.closed && source.M === wrapped);
    const authorized = (kind, key) => read(() => {
      if (!active() || !supported() || interrupted || source.ConnectedSucess1 !== true || source.IsOffline ||
          source.CacheStarted || room.IsGameStart !== true) return false;
      const game = runtime.game, seat = game?.SelfSeat;
      if (game?.SelfSeatIndex !== match.selfSeat || seat?.IsAiControl || game.CanOperationInGame?.() === false ||
          game.PokerCardSelector?.SelectedCards?.length || seat?.CurrentPokerCardSelector?.SelectedCards?.length) return false;
      const native = kind === 'play' && game.LastRequestPlayCardMsg;
      if (native && (native.SeatID !== match.selfSeat ||
          native.OptIndex?.high + ':' + native.OptIndex?.low !== key)) return false;
      const player = seat?.PlayerInfo?.ClientId;
      const row = room.GetTableSeatInfoByUserId?.(match.account)
        ?? room.TabbleSeatInfos?.datum?.find(s => s?.SeatID === match.selfSeat);
      if (row && (row.IsViewer || row.SeatID !== match.selfSeat ||
          String(positiveId(row.ClientId ?? row.ClientID)) !== match.account)) return false;
      return player != null ? String(positiveId(player)) === match.account : !!row;
    }) === true;

    // The stock client keeps its own buttons and can respond while a cloud
    // decision is pending. Never overwrite or repeat a native operation.
    if (typeof source.M === 'function') read(() => {
      scope.patch(source, 'M', original => function (id, body) {
        if (!scope.closed && requests.has(id) && (!outgoing || outgoing !== body) && !interrupted && active()) {
          interrupted = true;
          read(() => consume('manual-operation', { request: id }));
        }
        return original.apply(this, arguments);
      });
      wrapped = source.M;
    });
    function send(id, body) {
      if (outgoing || !authorized()) return false;
      outgoing = body;
      try { return source.M(id, body) !== false; }
      catch { return false; }
      finally { outgoing = null; }
    }
    function submit(kind, value) {
      if (!authorized()) return false;
      const action = state.begin(kind, value);
      if (!action) return false;
      const ok = read(() => current.receiver[actions[action.kind]](action.ids ?? action.value, action.wildRanks));
      if (!ok) state.sendFailed(action);
      return ok === true;
    }
    const controls = tableControls(state, () => current.receiver, submit, active);
    const can = (kind, key) => !used.has(kind + '/' + key) && controls.can(kind, key);
    return {
      authorized, send, controls: { ...controls, supported, can,
        send(plan, kind, key) {
          if (!can(kind, key) || !plans[kind]?.includes(plan?.kind)) return false;
          if (plan.ids != null && (!Array.isArray(plan.ids) || plan.ids.length !== new Set(plan.ids).size)) return false;
          // Reserve before sending. Native responses can synchronously reenter,
          // and a thrown send has an unknown delivery outcome.
          used.add(kind + '/' + key);
          return read(() => controls.send(plan, kind, key)) === true;
        },
      },
    };
  }

  function begin() {
    const start = opening;
    if (!start || !isNativePokerTable(runtime.scene())) return;
    opening = null;
    const { game } = runtime;
    const room = roomOf(runtime, proxy);
    const tableId = positiveId(room?.TableId);
    if (!tableId || room.IsReconnected || room.IsViewer || start.connection !== proxy.ConnId
        || start.account !== readPokerAccount(runtime) || Date.now() - start.time > 5000
        || !modeMatches(game, tableId, start.base)) return;
    const rows = room.TabbleSeatInfos?.datum;
    const seated = roster(rows);
    if (Array.isArray(rows) && (rows.some(row => row?.IsViewer &&
        String(positiveId(row.ClientId ?? row.ClientID)) === start.account) ||
        !seated && rows.filter(row => row && !row.IsViewer && positiveId(row.ClientId ?? row.ClientID)).length >= 3)) return;
    const confirmed = ticket?.tableId === tableId && ticket.account === start.account && ticket.connection === proxy.ConnId
      && Date.now() - ticket.time < 15000 ? ticket.seats : null;
    const seats = confirmed || seated || roster(game?.SeatInfos, true);
    const selfSeat = seats?.find(seat => String(seat.clientId) === start.account)?.id;
    ticket = null;
    if (selfSeat == null || game?.SelfSeatIndex != null && game.SelfSeatIndex !== selfSeat
        || seated && seated.some(({ id, clientId }) => seats[id].clientId !== clientId)
        || room.GetTableSeatInfoByUserId?.(seats[selfSeat].clientId)?.IsViewer === true) return;

    const match = { tableId, seats, selfSeat, account: start.account };
    // matchScores reads the same native room as the matching scene. Keep its
    // player models out of JSON, including diagnostic snapshots.
    Object.defineProperty(match, 'room', { value: room });
    const state = createPokerTableState(match);
    const scope = new ResourceScope();
    const current = deal = { scope, state, room, match, base: start.base, connection: proxy.ConnId };
    const consume = (type, data) => {
      if (deal !== current || scope.closed) return;
      state.receive(type, data);
      if (type === 'end') {
        // Converted and raw results can carry complementary beans and game ID.
        if (!current.ended) scope.timeout(() => close('result-timeout'), 15000);
        current.ended = true;
        if (data.settled && !current.settled) {
          current.settled = true;
          scope.timeout(() => close('settled'), 2500);
        }
      }
      onEvent?.(type, data, state.view());
    };
    const control = bindControls(current, consume);
    current.receiver = createPokerObservation(scope, match, consume, {
      knowsHandCard: state.knowsHandCard, getSkill: id => getSkill(runtime, id),
      sameTable: () => read(() => currentTable(current)),
      send: control?.send, authorized: control?.authorized,
    });
    listen(scope, room, 'LEAVE_TABLE_EVENT', leave);
    onOpen?.(match, origin || {}, control?.controls);
    current.receiver.accept(PROTOCOL.start, start, {});
  }

  function receive(id, packet) {
    try {
      const protocol = packet?.Protocol;
      if (life.closed || runtime.scope.closed || !protocol || protocol.Id != null && protocol.Id !== id
          || packet.isSend || protocol.isSend) return;
      const data = protocol.Data?.ProtoObj ?? protocol.ProtoObj;
      if (id === PROTOCOL.snapshot) return close('reconnect');
      if (id === PROTOCOL.start) {
        if (deal) close('new-game');
        const account = readPokerAccount(runtime);
        if (!account || !data || typeof data !== 'object') return;
        const base = data.base_data ?? data;
        // The server can start a game one scene transition before the native
        // table is mounted. Keep only the start fields, never a packet queue.
        opening = { account, connection: proxy.ConnId, time: Date.now(), base_score: data.base_score,
          base_multiplier: data.base_multiplier, base: {
            table_id: base.table_id || roomOf(runtime, proxy)?.TableId, model_id: base.model_id, sec_id: base.sec_id,
          } };
        begin();
        return;
      }
      if (opening) {
        begin();
        if (opening) {
          // Do not infer from a partial opening if native setup missed a deal.
          if (id !== PROTOCOL.phase && id !== PROTOCOL.rate) opening = null;
          return;
        }
      }
      if (!deal) return;
      if (result(id)) {
        const tableId = Number(deal.room.TableId);
        if (!sameSession(deal) || tableId && tableId !== deal.match.tableId) return close('session');
      } else {
        if (deal.ended) return;
        if (!currentTable(deal)) return close('table');
        if (id !== PROTOCOL.over && (!data || typeof data !== 'object')) return;
      }
      deal.receiver.accept(id, data, protocol);
    } catch {
      // Decoder, stale native getter or downstream error must never interrupt
      // the client's own event handlers, or continue with incomplete history.
      close('invalid-event');
    }
  }

  function leave() {
    if (!deal?.ended) close('leave');
  }

  function bind(next) {
    close('proxy');
    bindings?.dispose();
    proxy = next;
    if (!proxy) return;
    bindings = new ResourceScope();
    bindPackets(bindings, proxy, receive);
    listen(bindings, proxy, 'ClientLeavetableRep', leave);
    listen(bindings, proxy, 'ClientLoginRep', () => close('login'));
    listen(bindings, proxy, 'CsClientReconnectinfoNtf', () => close('reconnect'));
    listen(bindings, proxy, 'GsCModifyUserseatNtf', packet => {
      const protocol = packet?.Protocol;
      if (protocol?.Id !== 21208 || protocol.IsGameStart !== true) return;
      ticket = read(() => ({
        account: readPokerAccount(runtime), connection: proxy.ConnId, time: Date.now(),
        seats: roster(protocol.Infos), tableId: positiveId(roomOf(runtime, proxy)?.TableId),
      }));
    });
  }

  function sync() {
    if (life.closed || runtime.scope.closed) return;
    try {
      const next = server(runtime);
      if (next !== proxy) bind(next);
      const scene = runtime.scene();
      if (!isNativePokerTable(scene) && scene?.adManager?.PokerDDZData) {
        const account = readPokerAccount(runtime);
        origin = {
          get coinOwnCnt() { return account && readPokerAccount(runtime) === account ? scene.coinOwnCnt : undefined; },
          get adManager() {
            if (account && readPokerAccount(runtime) === account)
              return { PokerDDZData: { total_score: scene.adManager.PokerDDZData.total_score } };
          },
        };
      }
      if (opening) begin();
      if (deal && !sameSession(deal)) close('session');
      if (deal && !deal.ended && !currentTable(deal)) close('table');
    } catch {
      close('invalid-table');
    }
  }

  function dispose() {
    if (life.closed) return;
    life.dispose();
    detach?.();
    bindings?.dispose();
    close('disposed');
    proxy = origin = null;
  }

  let detach;
  detach = runtime.scope.add(dispose);
  listen(life, runtime.dispatcher, 'EXECUTE_SWITCH_SCENE', () => queueMicrotask(sync));
  return {
    sync, dispose,
    view: () => read(() => currentTable(deal) ? deal.state.view() : null) ?? null,
    remainingMs: () => read(() => currentTable(deal) ? deal.receiver.remainingMs() : 0) || 0,
  };
}
