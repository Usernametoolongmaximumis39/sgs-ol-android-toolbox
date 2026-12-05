import { legacyRobot } from '@toolbox/src/plugins/player-info/seat-labels.js';
import { findNativeListenerOwner } from '@toolbox/src/shared/native-manager.js';
import { read } from '@toolbox/src/shared/safe-read.js';

const rosterEvents = ['TABLE_INFO_REP_EVENT', 'SEAT_USER_UPDATE', 'GET_TABLE_INFO_RESET', 'GAME_START_EVENT'];

function canMarkRobot(context, seat) {
  if (!context || context.IsViewer || context.IsViewerOrReplay?.()
    || context.IsFilterUserInfo || context.IsFilterDFMatchUserInfo || seat.IsSelf || seat.IsFull === false) return false;
  const player = seat.PlayerInfo ?? seat.playerInfo;
  // IsAiControl also covers disconnected players and trusteeship.
  return seat.IsRobot === true || player?.IsRobot === true || player?.IsAnthropomorphicRobot === true
    || legacyRobot(player?.ClientId || seat.ClientID) === true;
}

function installGeneralRobotLabel(runtime) {
  const prototype = runtime.classes.GeneralToolWindow?.prototype;
  if (!prototype?.enterWindow) return;
  let marked;

  function restoreTitle(view) {
    if (!marked || (view && marked.view !== view)) return;
    const { view: dialog, title, label } = marked;
    marked = undefined;
    if (!dialog.destroyed && dialog.windowTitleTxt?.text === label) dialog.Title = title;
  }

  runtime.patch(prototype, 'enterWindow', original => function (...args) {
    restoreTitle();
    const result = original.apply(this, args);
    const [seat] = args;
    const title = this.windowTitleTxt?.text;
    if (seat && this.playerSeat === seat && !this.destroyed && typeof title === 'string' && title
      && read(() => canMarkRobot(runtime.game, seat))) {
      const label = `${title} · 人机`;
      this.Title = label;
      marked = { view: this, title, label };
    }
    return result;
  });
  runtime.patch(prototype, 'Close', original => function (...args) {
    const result = original.apply(this, args);
    restoreTitle(this);
    return result;
  });
  runtime.cleanup(restoreTitle);
}

export function installRoomNotice(runtime, game) {
  installGeneralRobotLabel(runtime);
  let room, proxy, listeners = [], generation = 0, visit;
  const reset = () => { generation++; visit = undefined; };

  function check() {
    const context = runtime.game;
    if (!room || context?.IsViewer || context?.IsViewerOrReplay?.()) return;
    const table = Number(room.TableId) || 0;
    const playing = room.IsGameStart && Array.isArray(context?.SeatInfos) ? context.SeatInfos : [];
    const self = Number(context?.CurrentPlayer?.ClientId);
    // A match can start without a waiting room. Only use a table-less roster
    // when it is the current player's active game.
    if (!table && !playing.some(seat => self > 0 && Number(seat?.ClientID) === self)) {
      visit = undefined;
      return;
    }
    if (!visit || (visit.table && table !== visit.table)) visit = { table, announced: false };
    if (table) visit.table = table;
    if (visit.announced) return;
    const bot = id => Number(id) !== self && legacyRobot(id) === true;
    const waiting = table && room.TabbleSeatInfos?.datum;
    if (!(Array.isArray(waiting) && waiting.some(seat => !seat?.IsViewer && bot(seat?.ClientId)))
      && !playing.some(seat => bot(seat?.ClientID))) return;
    if (typeof runtime.dispatcher?.ShowTextPrompt !== 'function') return;
    runtime.dispatcher.ShowTextPrompt('房间内有人机');
    visit.announced = true;
  }

  function queueCheck() {
    const token = generation;
    queueMicrotask(() => {
      if (!runtime.scope.closed && token === generation) check();
    });
  }

  function bind() {
    if (runtime.scope.closed) return;
    const nextProxy = read(() => runtime.classes.DailySignWindow.prototype.loginMgr.proxy) || game.getServerProxy();
    // The registered TableScene exposes the same room controller in both
    // clients, including matches which do not open a waiting-room scene.
    const nextRoom = read(() => runtime.classes.TableScene.prototype.rc) || read(() => runtime.scene()?.rc)
      || findNativeListenerOwner(nextProxy, ['ClientTableinfoRep', 'GsCModifyUserseatNtf'], owner => read(() => owner.TabbleSeatInfos));
    if (nextRoom !== room || nextProxy !== proxy) {
      for (const remove of listeners) remove();
      reset();
      room = nextRoom;
      proxy = nextProxy;
      listeners = rosterEvents.map(event => runtime.on(room, event, queueCheck));
      listeners.push(runtime.on(room, 'LEAVE_TABLE_EVENT', reset),
        runtime.on(proxy, 'ClientLeavetableRep', reset), runtime.on(proxy, 'ClientLoginRep', reset));
    }
    queueCheck();
  }

  runtime.on(runtime.dispatcher, 'EXECUTE_SWITCH_SCENE', () => queueMicrotask(bind));
  bind();
}
