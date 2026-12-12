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

function availableLines(win) {
  const lines = [];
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
      const cells = chars.map((_, i) => start + i * step);
      if (cells.every((index, i) => available[index] && win.gridSkillIdArr[index] === spell && win.WordsStr[index] === chars[i])) {
        lines.push({ key, cells });
      }
    }
  }
  return lines;
}

// Use the grid's own coordinate space even when the popup has been scaled.
// A cold popup may mount its items before their dimensions are available.
function showLines(laya, view, lines) {
  const { win } = view;
  const host = win.items[0]?.parent ?? win.contentSprite;
  if (!lines.length || !host?.addChild || host.destroyed || !laya.Sprite) {
    view.preview?.destroy();
    view.preview = null;
    return;
  }
  const paths = [];
  for (const { cells } of lines) {
    const first = win.items[cells[0]], last = win.items[cells[cells.length - 1]];
    if ((first.parent && first.parent !== host) || (last.parent && last.parent !== host)) continue;
    const vertical = cells[1] - cells[0] === SIDE;
    const dx = vertical ? Math.min(7, first.width * .13) : first.width / 2;
    const dy = vertical ? first.height / 2 : first.height - Math.min(6, first.height * .13);
    const path = [first.x + dx, first.y + dy, last.x + dx, last.y + dy];
    if (first.width > 0 && first.height > 0 && path.every(Number.isFinite)) paths.push([...path, vertical]);
  }
  const signature = JSON.stringify(paths);
  if (view.preview?.parent !== host || view.preview.destroyed) {
    view.preview?.destroy();
    const preview = view.preview = new laya.Sprite();
    preview.name = 'sgs-xushao-lines';
    preview.mouseEnabled = false;
    host.addChild(preview);
  } else if (view.signature === signature) return;
  const g = view.preview.graphics, edge = '#33200e', ink = '#ffdf89';
  g.clear();
  view.signature = signature;
  if (!g.drawLine || !g.drawCircle || !g.drawPoly) return;
  for (const [x, y, toX, toY, vertical] of paths) {
    g.drawLine(x, y, toX, toY, edge, 4);
    g.drawLine(x, y, toX, toY, ink, 2);
    g.drawCircle(x, y, 3, ink, edge, 1);
    g.drawPoly(toX, toY, vertical ? [-4, -4, 4, -4, 0, 5] : [-4, -4, -4, 4, 5, 0], ink, edge, 1);
  }
}

export function createXushaoAssist(runtime, activeScene, reportError) {
  const { window } = runtime;
  // The native window allocates a fresh WordsStr for every board.
  const submissionsByBoard = new WeakMap();
  let pending, current;

  function cancel() {
    if (pending) window.clearTimeout(pending.timer);
    pending = undefined;
  }

  function clear() {
    cancel();
    if (!current) return;
    for (const release of current.listeners) release();
    current.preview?.destroy();
    current = null;
  }

  function watch(win) {
    if (current?.win === win && current.words === win.WordsStr) return;
    clear();
    const words = win.WordsStr;
    let board = submissionsByBoard.get(words);
    if (!board) {
      board = { attempted: new Set(), awaiting: new Set() };
      submissionsByBoard.set(words, board);
    }
    const view = current = { win, words, board, listeners: [] };
    const patch = (name, wrap) => view.listeners.push(runtime.patch(win, name, wrap));
    patch('onItemDragStart', original => function (...args) {
      if (!view.automatic) cancel();
      return original.apply(this, args);
    });
    // The game clears a completed selection before the server confirms it.
    // A short manual drag can fit entirely between two periodic refreshes.
    const checksSelection = typeof win.checkSelectIds === 'function';
    if (checksSelection) patch('checkSelectIds', original => function (...args) {
      if (view.automatic || this.WordsStr !== words) return original.apply(this, args);
      cancel();
      const selected = this.selectIds.slice();
      const result = original.apply(this, args);
      if (this.WordsStr === words && !this.selectIds.length)
        for (const index of selected) board.awaiting.add(index);
      return result;
    });
    patch('onItemDragEnd', original => function (...args) {
      // Some builds finish the match directly in the release handler.
      const manual = !checksSelection && !view.automatic && this.WordsStr === words &&
        availableLines(this).find(({ cells }) => cells.length === this.selectIds.length &&
          cells.every((id, i) => id === this.selectIds[i]));
      const result = original.apply(this, args);
      if (manual && this.WordsStr === words && !this.selectIds.length)
        for (const index of manual.cells) board.awaiting.add(index);
      if (!view.automatic) refresh();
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
    const view = current, { board, words } = view;
    const lines = availableLines(win);
    showLines(window.Laya, view, lines);
    if (isSelecting(win) || !lines.length) { cancel(); return; }
    // Only the native match confirmation allows the next line to start.
    for (const index of board.awaiting) if (!win.matchedIds.includes(index)) return;
    board.awaiting.clear();
    if (pending || !lines.some(line => !board.attempted.has(line.key))) return;
    const timer = window.setTimeout(() => {
      if (current !== view || pending?.timer !== timer) return;
      pending = undefined;
      try {
        if (ownBoard(runtime, activeScene()) !== win || win.WordsStr !== words) { clear(); return; }
        if (isSelecting(win) || board.awaiting.size) return;
        const line = availableLines(win).find(line => !board.attempted.has(line.key));
        if (!line) return;
        // The native mouse-up finishes the progress UI after the final match.
        board.attempted.add(line.key);
        for (const cell of line.cells) board.awaiting.add(cell);
        view.automatic = true;
        win.onItemDragStart(line.cells[0]);
        for (const index of line.cells.slice(1)) {
          if (win.destroyed || current !== view || win.WordsStr !== words) break;
          win.onItemMouseIn(index);
        }
        if (!win.destroyed && current === view && win.WordsStr === words) win.onItemDragEnd(line.cells[line.cells.length - 1]);
        refresh();
      } catch (error) { clear(); reportError(error); }
      finally { view.automatic = false; }
    }, 1000 + Math.floor(Math.random() * 2001));
    pending = { timer };
  }

  function onWindow(event) {
    if ((event?.WindowName ?? event) === WINDOW_NAME) refresh();
  }
  return { clear, update, onWindow };
}
