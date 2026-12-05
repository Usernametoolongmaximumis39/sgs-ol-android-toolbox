import { nativeSeat } from '../../core/seat.js';
import { ResourceScope } from '../../core/resources.js';
import { read } from '../../shared/info-runtime.js';
import { DEFAULT_NATIVE_PALETTE, mixNativeColors } from '../../ui/native-theme.js';
import { playerId } from './identity.js';
import { drawRobotIcon } from './robot-icon.js';

// Classic only initializes this strip automatically in these modes.
const NATIVE_NAME_MODES = new Set([1, 4, 22, 28, 33, 61, 73, 74, 84, 85, 174]);
const PEAK_MATCH = 172;

export function legacyRobot(id) {
  const n = playerId(id);
  return n === null ? null : n > 4000000000;
}

function canShow(ctx, snapshot, modeId) {
  if (!snapshot.inGame || snapshot.isReplay || snapshot.pokerTable || snapshot.pokerReplay) return false;
  const game = read(() => ctx.game.getClass('GameContext'));
  if (read(() => game.IsViewerOrReplay()) || read(() => game.IsMatchOB)
    || read(() => game.IsFilterUserInfo) || read(() => game.IsFilterDFMatchUserInfo) || modeId === PEAK_MATCH) return false;
  const proto = read(() => ctx.game.getClass('CreateTableWindow').prototype);
  // The Classic build keeps GameContext private. This registered window getter
  // reads its active mode without opening or constructing a window.
  const mode = read(() => game.GetModeVO()) ?? read(() => Object.getOwnPropertyDescriptor(proto, 'curModeVo').get.call(proto));
  const current = Number(read(() => mode.ModeID));
  if (current === PEAK_MATCH || read(() => mode.IsHideUserInfo) === true) return false;
  return read(() => mode.IsHideUserInfo) === false && (modeId == null || current === modeId)
    || NATIVE_NAME_MODES.has(modeId);
}

function account(ui, seat = nativeSeat(ui)) {
  if (!seat || read(() => seat.IsFull) === false || read(() => seat.IsHide) === true) return null;
  const user = read(() => seat.PlayerInfo) ?? read(() => seat.playerInfo);
  const id = playerId(read(() => user.ClientId) ?? read(() => user.clientId));
  const robot = read(() => user.IsRobot) === true || read(() => user.IsAnthropomorphicRobot) === true
    || legacyRobot(id) === true;
  return id || robot ? { id, robot, user } : null;
}

function afterSetter(scope, node, key, update) {
  const own = Object.getOwnPropertyDescriptor(node, key);
  let descriptor = own;
  for (let parent = Object.getPrototypeOf(node); !descriptor && parent; parent = Object.getPrototypeOf(parent)) {
    descriptor = Object.getOwnPropertyDescriptor(parent, key);
  }
  if (!descriptor?.set || own?.configurable === false) return;
  const set = function (value) {
    descriptor.set.call(this, value);
    if (this === node) update();
  };
  Object.defineProperty(node, key, { ...descriptor, configurable: true, set });
  scope.add(() => {
    if (Object.getOwnPropertyDescriptor(node, key)?.set !== set) return;
    if (own) Object.defineProperty(node, key, own);
    else delete node[key];
  });
}

function createStrip(ctx, ui, top, color) {
  const nodes = ['playerNameBg', 'playerNameTxt', 'playerLevelTxt'];
  const originalNodes = nodes.map(key => top[key]);
  const scope = new ResourceScope();
  let icon, iconColor, nativeUser, nativeLevel, nativeName;

  function renderRobot() {
    const { playerNameBg: bg, playerNameTxt: name, playerLevelTxt: level } = top;
    const L = ctx.window.Laya ?? ctx.window.laya;
    if (!account(ui)?.robot || ui.destroyed || top.destroyed || !bg?.width || !bg.height
      || !name || !L?.Sprite || !top.textSprite?.addChild) {
      if (icon) icon.visible = false;
      return;
    }
    const visible = top.visible !== false && top.textVisible !== false;
    bg.visible = visible;
    name.visible = false;
    if (level) level.visible = false;
    if (!visible) {
      if (icon) icon.visible = false;
      return;
    }
    if (icon?.parent !== top.textSprite) {
      icon?.destroy();
      icon = new L.Sprite();
      icon.name = 'sgs-seat-robot';
      icon.mouseEnabled = false;
      top.textSprite.addChild(icon);
      iconColor = undefined;
    }
    const nextColor = color();
    if (iconColor !== nextColor) { drawRobotIcon(icon.graphics, nextColor); iconColor = nextColor; }
    const width = bg.renderWidth || bg.width;
    const height = bg.renderHeight || bg.height;
    const scale = Math.min(1, (height - 1) / 15);
    icon.scale(scale, scale);
    icon.pos(Math.round((bg.renderX ?? bg.x) + (width - 28 * scale) / 2),
      Math.round((bg.renderY ?? bg.y) + (height - 15 * scale) / 2));
    icon.visible = true;
  }

  top.createPlayerNameBg();
  if (top.playerNameBg) top.createPlayerName();
  const created = nodes.map((key, index) => !originalNodes[index] ? top[key] : null);
  function removeCreated() {
    for (const [index, key] of nodes.entries()) {
      if (!created[index] || top[key] !== created[index]) continue;
      if (typeof created[index].clear === 'function') created[index].clear();
      else created[index].destroy?.();
      top[key] = originalNodes[index];
    }
  }
  if (!top.playerNameBg || !top.playerNameTxt) { removeCreated(); return null; }
  for (const key of ['layout', 'UpdatePlayerName']) {
    scope.patch(top, key, original => function (...args) {
      const result = Reflect.apply(original, this, args);
      if (this === top) {
        if (key === 'UpdatePlayerName') {
          [nativeUser] = args;
          nativeLevel = read(() => nativeUser.UserLevel);
          nativeName = read(() => nativeUser.ShowName);
        }
        renderRobot();
      }
      return result;
    });
  }
  for (const key of ['visible', 'TextVisible']) afterSetter(scope, top, key, renderRobot);
  return {
    update({ user, robot }) {
      if (user !== nativeUser || read(() => user.UserLevel) !== nativeLevel || read(() => user.ShowName) !== nativeName) {
        top.UpdatePlayerName(user);
        top.layout();
      } else if (robot) renderRobot();
      else if (top.playerNameVisible === true && top.visible !== false && top.textVisible !== false
        && (top.playerNameBg?.visible === false || top.playerNameTxt?.visible === false || top.playerLevelTxt?.visible === false)) {
        top.SetPlayNameVisible?.(true);
      }
    },
    remove() {
      scope.dispose();
      icon?.destroy();
      removeCreated();
      if (!top.destroyed && top.textSprite && top.playerNameBg && top.playerNameTxt) {
        top.UpdatePlayerName(account(ui)?.user);
        top.layout();
      }
    },
  };
}

export function createSeatLabels(ctx) {
  const entries = new Map();
  let color = DEFAULT_NATIVE_PALETTE.accent;
  const clear = () => {
    for (const { strip } of entries.values()) strip.remove();
    entries.clear();
  };
  ctx.scope.add(clear);
  if (ctx.ui?.nativeTheme) ctx.scope.add(ctx.ui.nativeTheme.watch(p => {
    // The game keeps the nameplate dark even with a light toolbox theme.
    color = ctx.themes?.current?.tokens?.scheme === 'light' ? mixNativeColors(p.accent, '#ffffff', .48) : p.accent;
    for (const [ui, { strip }] of entries) {
      const details = account(ui);
      if (details?.robot) strip.update(details);
    }
  }));
  return { clear, update(snapshot, modeId, seats) {
    if (!canShow(ctx, snapshot, modeId)) { clear(); return; }
    const selfUI = read(() => ctx.game.getSelfSeatUI?.());
    const selfSeat = nativeSeat(selfUI);
    const selfId = playerId(read(() => ctx.game.getSelf()?.ClientId));
    const active = new Set();
    for (const ui of seats) {
      const seat = nativeSeat(ui);
      if (!seat || ui === selfUI || seat === selfSeat || read(() => seat.IsSelf) === true) continue;
      const top = ui.otherTopManager;
      const details = account(ui, seat);
      if (ui.destroyed || top?.destroyed || !details || (selfId !== null && details.id === selfId) || !top?.textSprite
        || ['createPlayerNameBg', 'createPlayerName', 'UpdatePlayerName', 'layout'].some(key => typeof top[key] !== 'function')) continue;
      let entry = entries.get(ui);
      if (entry && (entry.top !== top || entry.seat !== seat)) {
        entry.strip.remove();
        entries.delete(ui);
        entry = null;
      }
      if (!entry) {
        const strip = createStrip(ctx, ui, top, () => color);
        if (!strip) continue;
        entries.set(ui, entry = { top, strip, seat });
      }
      entry.strip.update(details);
      active.add(ui);
    }
    for (const [ui, { strip }] of entries) {
      if (active.has(ui)) continue;
      strip.remove();
      entries.delete(ui);
    }
  } };
}
