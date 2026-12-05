import { nativeSeat } from '@toolbox/src/core/seat.js';
import { shownBattleWindow } from '@toolbox/src/plugins/play-assist/native-window.js';
import { XUSHAO_POOL } from '@toolbox/src/plugins/play-assist/xushao-pool.js';
import { findNativeListenerOwner } from '@toolbox/src/shared/native-manager.js';
import { read } from '@toolbox/src/shared/safe-read.js';

const SIDE = 6;
const CELLS = SIDE * SIDE;
const WINDOW_NAME = 'PingJianWindow';
const titlesBySpell = new Map(XUSHAO_POOL.map(({ spell, name }) => [spell, Array.from(name)]));
const fullGrid = value => Array.isArray(value) && value.length === CELLS;
const isSelecting = win => win.isDraging || win.selectIds.length > 0;

function visible(win) {
  if (!win?.parent || win.isClosing || win.closeing || win.loading || win.IsLoading) return false;
  for (let node = win; node; node = node.parent) if (node.destroyed || node.visible === false) return false;
  return true;
}

function ownBoard(runtime, scene) {
  const seat = nativeSeat(scene?.SelfSeatUi);
  if (seat?.IsSelf !== true || scene.isNormalOver) return null;
  const stage = runtime.window.Laya?.stage;
  let win = shownBattleWindow({ game: { getDispatcher: () => runtime.dispatcher } }, stage, scene, WINDOW_NAME);
  if (!win) {
    const manager = findNativeListenerOwner(scene.ged || runtime.dispatcher, ['OPEN_WINDOW', 'HIDE_WINDOW'],
      caller => typeof caller?.GetWindowData === 'function');
    const data = read(() => manager.GetWindowData(WINDOW_NAME));
    const windows = stage?.getChildByName?.('WindowLayer');
    const popups = stage?.getChildByName?.('PopUpLayer') ?? windows?.getChildByName?.('PopUpLayer');
    win = [data?.window ?? data, windows?.getChildByName?.(WINDOW_NAME),
      popups?.getChildByName?.(WINDOW_NAME), stage?.getChildByName?.(WINDOW_NAME)].find(visible);
  }
  if (!win || win.seat !== seat || win.viewMode || win.hasPicked || win.mouseEnabled === false
    || Number(win.Skill?.ID ?? win.Skill?.SkillId) !== 3911 || win.row !== SIDE
    || !fullGrid(win.items) || !fullGrid(win.WordsStr) || !fullGrid(win.gridSkillIdArr)
    || !Array.isArray(win.matchedIds) || !Array.isArray(win.selectIds)
    || typeof win.onItemDragStart !== 'function' || typeof win.onItemMouseIn !== 'function'
    || typeof win.onItemDragEnd !== 'function') return null;
  return win;
}

function nextLine(win, attempted) {
  if (isSelecting(win)) return null;
  // An egg covers the lettering without disabling the underlying cell.
  const available = win.items.map((item, index) =>
    !!item && !item.destroyed && item.type !== 1 && !win.matchedIds.includes(index));
  for (let start = 0; start < CELLS; start++) {
    const spell = win.gridSkillIdArr[start], chars = titlesBySpell.get(spell);
    if (!available[start] || !chars || chars[0] !== win.WordsStr[start]) continue;
    for (const step of [1, SIDE]) {
      const end = start + (chars.length - 1) * step;
      if (end >= CELLS || (step === 1 && Math.floor(start / SIDE) !== Math.floor(end / SIDE))) continue;
      const key = spell + ':' + start + ':' + end;
      if (attempted.has(key)) continue;
      const cells = chars.map((_, i) => start + i * step);
      if (cells.every((index, i) => available[index] && win.gridSkillIdArr[index] === spell && win.WordsStr[index] === chars[i])) {
        return { key, cells };
      }
    }
  }
  return null;
}

export function createXushaoAssist(runtime, activeScene, reportError) {
  const { window } = runtime;
  // The native window allocates a fresh WordsStr for every board.
  const submissionsByBoard = new WeakMap();
  let pending, watched, automatic = false;
  let offStart, offEnd;

  function cancel() {
    if (pending) window.clearTimeout(pending.timer);
    pending = undefined;
  }

  function clear() {
    cancel();
    offStart?.(); offEnd?.();
    watched = offStart = offEnd = undefined;
  }

  function watch(win) {
    if (watched === win) return;
    clear();
    watched = win;
    offStart = runtime.patch(win, 'onItemDragStart', original => function (...args) {
      if (!automatic) cancel();
      return original.apply(this, args);
    });
    offEnd = runtime.patch(win, 'onItemDragEnd', original => function (...args) {
      const result = original.apply(this, args);
      if (!automatic) refresh();
      return result;
    });
  }

  function refresh() {
    try { update(activeScene()); }
    catch (error) { clear(); reportError(error); }
  }

  function update(scene) {
    const win = ownBoard(runtime, scene);
    if (!win) { clear(); return; }
    watch(win);
    if (isSelecting(win)) { cancel(); return; }
    const words = win.WordsStr;
    if (pending?.win === win && pending.words === words) return;
    cancel();
    let board = submissionsByBoard.get(words);
    if (!board) {
      board = { attempted: new Set(), awaiting: null };
      submissionsByBoard.set(words, board);
    }
    // Only the native match confirmation allows the next line to start.
    if (board.awaiting) {
      if (!board.awaiting.every(index => win.matchedIds.includes(index))) return;
      board.awaiting = null;
    }
    if (!nextLine(win, board.attempted)) return;
    const timer = window.setTimeout(() => {
      pending = undefined;
      try {
        if (ownBoard(runtime, activeScene()) !== win || win.WordsStr !== words) return;
        const line = nextLine(win, board.attempted);
        if (!line) return;
        // The native mouse-up finishes the progress UI after the final match.
        board.attempted.add(line.key);
        board.awaiting = line.cells;
        automatic = true;
        win.onItemDragStart(line.cells[0]);
        for (const index of line.cells.slice(1)) {
          if (win.destroyed) break;
          win.onItemMouseIn(index);
        }
        if (!win.destroyed) win.onItemDragEnd(line.cells[line.cells.length - 1]);
        refresh();
      } catch (error) { clear(); reportError(error); }
      finally { automatic = false; }
    }, 1000 + Math.floor(Math.random() * 2001));
    pending = { win, words, timer };
  }

  return { clear, update };
}
