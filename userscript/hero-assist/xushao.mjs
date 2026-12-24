import { createConflictPicker } from './xushao-picker.mjs';
import { nativeSeat } from '@toolbox/src/core/seat.js';
import { shownBattleWindow } from '@toolbox/src/plugins/play-assist/native-window.js';
import { XUSHAO_POOL } from '@toolbox/src/plugins/play-assist/xushao-pool.js';
import { findNativeListenerOwner } from '@toolbox/src/shared/native-manager.js';
import { read } from '@toolbox/src/shared/safe-read.js';

const SIDE = 6;
const CELLS = SIDE * SIDE;
const WINDOW_NAME = 'PingJianWindow';
const titlesByFirst = new Map();
for (const entry of XUSHAO_POOL) {
  const chars = Array.from(entry.name);
  if (!titlesByFirst.has(chars[0])) titlesByFirst.set(chars[0], []);
  titlesByFirst.get(chars[0]).push({ ...entry, chars });
}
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
  if (!win || win.seat !== seat || win.viewMode || win.hasPicked || win.isTimerEnd || win.countDownEnd || win.mouseEnabled === false
    || Number(win.Skill?.ID ?? win.Skill?.SkillId) !== 3911 || win.row !== SIDE
    || !fullGrid(win.items) || !fullGrid(win.WordsStr) || !fullGrid(win.gridSkillIdsArr ?? win.gridSkillIdArr)
    || !Array.isArray(win.matchedIds) || !Array.isArray(win.selectIds)
    || typeof win.onItemDragStart !== 'function' || typeof win.onItemMouseIn !== 'function'
    || typeof win.onItemDragEnd !== 'function') return null;
  return win;
}

function declared(params, line) {
  // Show keeps the original board as [count, start, end, achievement, ..., fillCount, ...].
  if (params == null) return true;
  if (!Array.isArray(params) || !Number.isInteger(params[0]) || params[0] < 1 || params[0] > CELLS) return false;
  for (let i = 1; i <= params[0] * 4; i += 4) {
    if (params[i] === line.cells[0] && params[i + 1] === line.cells[line.cells.length - 1]
      && params[i + 2] === line.entry.id) return true;
  }
  return false;
}

function availableLines(win) {
  const lines = [], mixed = [];
  const groups = win.gridSkillIdsArr;
  // Eggs cover the lettering. The underlying cell is still selectable.
  const available = win.items.map((item, index) =>
    !!item && !item.destroyed && item.type !== 1 && !win.matchedIds.includes(index));
  for (let start = 0; start < CELLS; start++) {
    if (!available[start]) continue;
    // The shared letter may be the first letter of either achievement.
    for (const entry of titlesByFirst.get(win.WordsStr[start]) || []) {
      const { chars, spell } = entry;
      for (const step of [1, SIDE]) {
        const end = start + (chars.length - 1) * step;
        if (end >= CELLS || (step === 1 && Math.floor(start / SIDE) !== Math.floor(end / SIDE))) continue;
        const cells = chars.map((_, i) => start + i * step);
        if (!cells.every((index, i) => available[index] && win.WordsStr[index] === chars[i])) continue;
        // New grids retain every crossing membership. Only legacy grids
        // need to reconstruct an overwritten spell from the other line.
        const other = cells.filter(index => groups
          ? !Array.isArray(groups[index]) || !groups[index].includes(spell)
          : win.gridSkillIdArr[index] !== spell);
        const line = { key: `${spell}:${start}:${end}`, cells, entry, shared: other[0] };
        if (!other.length) lines.push(line);
        else if (other.length === 1) mixed.push(line);
      }
    }
  }
  if (groups) return lines;
  // Legacy initDatas writes one spell per cell, so the later line owns the crossing.
  // Never accept an isolated mismatch, a filler or a partial second word.
  const params = win.args?.[1]?.params;
  for (const line of mixed) {
    if (declared(params, line) && lines.some(owner => owner.shared == null && owner.cells.includes(line.shared)
      && owner.entry.spell === win.gridSkillIdArr[line.shared] && declared(params, owner))) lines.push(line);
  }
  return lines;
}

function splitLines(lines) {
  const byCell = new Map(), conflicts = new Set();
  let choice;
  for (const line of lines) for (const cell of line.cells) {
    if (!byCell.has(cell)) byCell.set(cell, []);
    const options = byCell.get(cell);
    options.push(line);
    if (options.length > 1) {
      conflicts.add(options[0]);
      conflicts.add(line);
      choice ??= { cell, options };
    }
  }
  return { choice, automatic: lines.find(line => !conflicts.has(line)) };
}

function lastSecond(win) {
  const timer = win.countdownTimer;
  if (!timer?.countTween || timer.destroyed || timer.visible === false || timer.parent === null) return false;
  // During reserve time RemainValue still describes the finished main bar.
  if (!timer.onReserveTime && timer.reserveTime > 0 && timer.reserveTimeBar?.visible) return false;
  const total = timer.TotalTime, progress = timer.tweenPos;
  const left = total > 0 && Number.isFinite(progress) ? total - total * progress : timer.RemainValue;
  return Number.isFinite(left) && left > 0 && left <= 1;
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
    current.picker?.release();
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
    function finishSelection(original, args) {
      if (current !== view || win.WordsStr !== words) return original.apply(win, args);
      if (!view.automatic) cancel();
      const selected = win.selectIds.slice();
      const line = selected.length && ownBoard(runtime, activeScene()) === win &&
        availableLines(win).find(candidate => candidate.cells.length === selected.length &&
          candidate.cells.every(cell => selected.includes(cell) && (view.automatic || !board.awaiting.has(cell))));
      // Legacy clients keep only the last spell at a crossing. Resolve it
      // for this native check only, even when the check throws or swaps boards.
      let result;
      if (line && line.shared != null) {
        const ids = win.gridSkillIdArr, resolved = ids.slice();
        resolved[line.shared] = line.entry.spell;
        win.gridSkillIdArr = resolved;
        try { result = original.apply(win, args); }
        finally { if (win.gridSkillIdArr === resolved) win.gridSkillIdArr = ids; }
      } else result = original.apply(win, args);
      // A rejected partial drag can also clear selectIds without any reply.
      if (line && win.WordsStr === words && !view.automatic && !win.selectIds.length) {
        for (const cell of selected) board.awaiting.add(cell);
      }
      return result;
    }
    if (checksSelection) patch('checkSelectIds', original => function (...args) {
      return finishSelection(original, args);
    });
    patch('onItemDragEnd', original => function (...args) {
      const result = checksSelection ? original.apply(this, args) : finishSelection(original, args);
      if (!view.automatic) refresh();
      return result;
    });
  }

  function refresh() {
    try { update(activeScene()); }
    catch (error) { clear(); reportError(error); }
  }

  function submit(view, line) {
    const { win, board, words } = view;
    cancel();
    board.attempted.add(line.key);
    for (const index of line.cells) board.awaiting.add(index);
    view.automatic = true;
    try {
      win.onItemDragStart(line.cells[0]);
      // The native window can still reject input while opening. No reply
      // will ever arrive if it did not even begin a selection.
      if (!win.isDraging && !win.selectIds.length) {
        board.attempted.delete(line.key);
        for (const index of line.cells) board.awaiting.delete(index);
        return;
      }
      for (const index of line.cells.slice(1)) {
        if (win.destroyed || current !== view || win.WordsStr !== words) break;
        win.onItemMouseIn(index);
      }
      if (!win.destroyed && current === view && win.WordsStr === words) win.onItemDragEnd(line.cells[line.cells.length - 1]);
    } finally { view.automatic = false; }
    if (current === view) update(activeScene());
  }
  function showChoice(view, choice) {
    const key = choice?.options.map(line => line.key).join('|');
    if (view.picker && (view.picker.key !== key || view.picker.root.destroyed)) {
      view.picker.release();
      view.picker = null;
    }
    if (!choice || view.picker) return;
    const picker = createConflictPicker(runtime, view.win, choice, selected => {
      if (current !== view || view.picker !== picker || view.win.WordsStr !== view.words || runtime.scope?.closed) return;
      try {
        const scene = activeScene();
        if (ownBoard(runtime, scene) !== view.win) { clear(); return; }
        update(scene, selected);
      } catch (error) { clear(); reportError(error); }
    });
    if (picker) { picker.key = key; view.picker = picker; }
  }
  function update(scene, selected, due = false) {
    const win = ownBoard(runtime, scene);
    if (!win) { clear(); return; }
    if (current?.win !== win || current.words !== win.WordsStr) watch(win);
    const view = current, { board } = view;
    const lines = availableLines(win);
    showLines(window.Laya, view, lines);
    for (const index of board.awaiting) if (win.matchedIds.includes(index)) board.awaiting.delete(index);
    const { choice, automatic } = splitLines(lines.filter(line => !board.attempted.has(line.key)
      && !line.cells.some(cell => board.awaiting.has(cell))));
    if (isSelecting(win)) {
      cancel();
      showChoice(view, null);
      return;
    }
    // A click may arrive while an unrelated line is awaiting acknowledgement.
    // Keep that choice ahead of all ordinary delays, but never send twice.
    const options = choice?.options;
    let picked = options?.find(line => line.key === (selected ?? view.chosen));
    if (!picked && options && lastSecond(win)) picked = options[Math.floor(Math.random() * options.length)];
    view.chosen = picked?.key;
    showChoice(view, picked ? null : choice);
    if (board.awaiting.size || view.automatic) { cancel(); return; }
    if (picked) return submit(view, picked);
    if (!automatic) { cancel(); return; }
    if (due) return submit(view, automatic);
    if (pending) return;
    const timer = window.setTimeout(() => {
      if (current !== view || pending?.timer !== timer) return;
      cancel();
      try {
        const scene = activeScene();
        if (ownBoard(runtime, scene) !== win || win.WordsStr !== view.words) { clear(); return; }
        update(scene, undefined, true);
      } catch (error) { clear(); reportError(error); }
    }, 1000 + Math.floor(Math.random() * 2001));
    pending = { timer };
  }
  function onWindow(event) {
    if ((event?.WindowName ?? event) === WINDOW_NAME) refresh();
  }
  return { clear, update, onWindow };
}
