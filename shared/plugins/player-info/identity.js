import { nativeSeat } from '../../core/seat.js';
import { read } from '../../shared/info-runtime.js';

const ROLES = [1, 2, 2, 4, 3, 3, 3, 3];
export function playerId(value) {
  if (typeof value !== 'number' && typeof value !== 'string' || String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
const figureManager = ui => read(() => ui.FigureManager) ?? read(() => ui.figureManager);
const seatAccount = ui => {
  const seat = nativeSeat(ui);
  const user = read(() => seat.PlayerInfo) ?? read(() => seat.playerInfo);
  return read(() => seat.IsFull) === false ? null : playerId(read(() => user.ClientId) ?? read(() => user.clientId));
};
function hasNativeFigure(ui) {
  const seat = nativeSeat(ui);
  const figure = read(() => seat.Figure) ?? read(() => seat.figure);
  const subFigure = read(() => seat.SubFigure) ?? read(() => seat.subFigure);
  return Number(figure) > 0 || Number(subFigure) > 0;
}
const hasShownSubFigure = manager => Number(read(() => manager.subFigureValue)) > 0;
const chooseFigure = setting => read(() => setting.IsChooseFigure) ?? [5, 6, 7].includes(read(() => setting.RandMode));
function supportsIdentityHints(modeId, setting) {
  // Dark Currents is also available in the eight-player Supreme room (22).
  return modeId === 73 || modeId === 74 || modeId === 22 && read(() => setting.isHiddenCurrents) === true;
}
export function roomMode(tableId) {
  // Native TableSimpleId subtracts 100000 * (1000 * group + mode).
  const n = Number(tableId);
  return Number.isSafeInteger(n) && n >= 100000 ? Math.floor(n / 100000) % 1000 : null;
}
export function roomController(ctx) {
  const guard = value => (value.TableSetting || value.tableSetting) && (value.TabbleSeatInfos || value.tabbleSeatInfos);
  // The native singleton is often closed over and absent from ClassUtils.
  // Its already-installed proxy handlers retain the controller instance.
  for (const event of ['ClientTableinfoRep', 'GsCModifyUserseatNtf', 'ClientTableInfoRep', '20508', '21208']) {
    const found = ctx.native?.manager?.('RoomControler', event, guard);
    if (found) return found;
  }
  return null;
}
function waitingRoles(setting, roster) {
  if (chooseFigure(setting) !== true || !Array.isArray(roster) || roster.length !== 8) return null;
  // The waiting room draws role icons by waiting-seat ID, even if the battle reorders players.
  const positions = Array.from(roster, row => read(() => row.SeatID));
  const hasPositions = positions.some(position => position != null);
  if (hasPositions && (new Set(positions).size !== 8
    || positions.some(position => !Number.isInteger(position) || position < 0 || position >= 8))) return null;
  const roomIds = Array.from(roster, row => playerId(read(() => row.ClientId)) ?? playerId(read(() => row.SeatPlayerInfo.ClientId)
    ?? read(() => row.playerInfo.ClientId) ?? read(() => row.playerInfo.clientId)));
  if (roomIds.includes(null) || new Set(roomIds).size !== 8) return null;
  const doubleSpy = read(() => setting.DoubleNeiJian) === true;
  return new Map(roomIds.map((id, index) => {
    const position = hasPositions ? positions[index] : index;
    return [id, position === 4 && doubleSpy ? 4 : ROLES[position]];
  }));
}

function missingFigures(seats, seatIds, roles, owned) {
  return seats.flatMap((ui, i) => {
    const role = roles.get(seatIds[i]);
    if (!role) return [];
    const target = figureManager(ui), shown = read(() => target.Figure);
    if (hasNativeFigure(ui) || hasShownSubFigure(target) || !owned.has(target) && Number(shown) > 0) return [];
    return [{ ui, role, id: seatIds[i] }];
  });
}

export function inferIdentities({ modeId, setting, roster, seats, blocked = false, owned = new Set() }) {
  if (blocked || !supportsIdentityHints(modeId, setting) || !Array.isArray(seats) || seats.length !== 8) return [];
  const roles = waitingRoles(setting, roster);
  const seatIds = seats.map(seatAccount);
  if (!roles || new Set(seatIds).size !== 8 || seatIds.some(id => !roles.has(id))) return [];
  return missingFigures(seats, seatIds, roles, owned);
}
export function createIdentityHints(ctx) {
  const entries = new Map();
  let matchRoles, tableId;
  const stillApplied = e => e.owned && e.manager.Figure === e.applied && !hasShownSubFigure(e.manager);
  function remove(ui) {
    const e = entries.get(ui); if (!e) return;
    entries.delete(ui);
    if (!e.manager.destroyed && stillApplied(e)) {
      e.writing = true;
      try { e.manager.SetFigure(e.before); } finally { e.writing = false; e.release(); }
    } else e.release();
  }
  function clear() {
    matchRoles = tableId = undefined;
    for (const ui of [...entries.keys()]) remove(ui);
  }
  ctx.scope.add(clear);
  return { clear, update(snapshot, blocked, seats = read(() => ctx.game.getSeatUIs()) || [], rc = roomController(ctx)) {
    const setting = read(() => rc.TableSetting) ?? read(() => rc.tableSetting);
    const nextTable = playerId(read(() => rc.TableId));
    const modeId = snapshot.modeId ?? roomMode(nextTable ?? tableId);
    if (!snapshot.inGame || snapshot.isReplay || blocked || read(() => rc.isReconnected) === true || read(() => rc.IsGameStart) === false
      || !supportsIdentityHints(modeId, setting) || setting && !chooseFigure(setting)) { clear(); return; }
    if (nextTable !== null && tableId !== nextTable) { clear(); tableId = nextTable; }
    const seatIds = seats.map(seatAccount);
    const occupied = seatIds.filter(id => id !== null);
    const unique = new Set(occupied);
    if (occupied.length !== unique.size) {
      for (const ui of [...entries.keys()]) remove(ui);
      return;
    }
    if (!matchRoles) {
      const roster = read(() => (rc.TabbleSeatInfos ?? rc.tabbleSeatInfos).datum);
      const roles = waitingRoles(setting, roster);
      // An active room may build battle UIs a few seats at a time. The full
      // waiting roster must still match every account observed on the table.
      if (roles && (occupied.length === 8 || occupied.length > 0 && read(() => rc.IsGameStart) === true)
        && occupied.every(id => roles.has(id))) matchRoles = roles;
    }
    const owned = new Set([...entries.values()].filter(stillApplied).map(e => e.manager));
    const rows = matchRoles ? missingFigures(seats, seatIds, matchRoles, owned) : [];
    const active = new Set();
    for (const { ui, role, id } of rows) {
      const target = figureManager(ui);
      if (!target || target.destroyed || typeof target.SetFigure !== 'function') continue;
      let e = entries.get(ui);
      if (e && (e.manager !== target || e.applied !== role || e.id !== id || !owned.has(target))) { remove(ui); e = null; }
      active.add(ui);
      if (e) continue;
      e = { manager: target, id, before: target.Figure || 0, applied: role, owned: true, writing: false, release: () => {} };
      e.release = ctx.scope.patch(target, 'SetFigure', original => function (...args) {
        if (!e.writing) {
          // A native zero refresh during this verified match keeps the public
          // room role steady. Explicit native reveals always take precedence.
          if (e.owned && this === target && args[0] === 0 && !args[1] && !hasShownSubFigure(target)
            && read(() => rc.IsGameStart) !== false && seatAccount(ui) === id && !hasNativeFigure(ui)) args[0] = role;
          else e.owned = false;
        }
        return original.apply(this, args);
      });
      entries.set(ui, e); e.writing = true;
      try { target.SetFigure(role, 0); } finally { e.writing = false; }
    }
    for (const ui of [...entries.keys()]) if (!active.has(ui)) remove(ui);
  } };
}
