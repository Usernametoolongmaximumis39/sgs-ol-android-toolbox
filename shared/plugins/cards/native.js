import { observedHandCandidates, indexHandCards, zoneKey, seatLabel } from './model.js';
import { createSortControls, sortControlsOrigin } from './sort-controls.js';
import { createShanheAutoPlay } from './shanhe-auto-play.js';
import { createCountdowns } from './countdowns.js';
import { nativeAnchor } from '../../shared/card-reveals.js';
import { createBattleReveals } from './battle-reveals.js';
import { pokerRevealedHand } from '../../shared/card-miniatures.js';
import { createSkillCounts } from './skill-counts.js';
import { compareHandTypes } from './hand-order.js';
import { createHandGrouping, setHandGroupingMode } from './hand-groups.js';
import { cardNotes, createSourceReader } from './source-description.js';
import { createSourceTags } from './source-tags.js';
export { handSourceAnchor } from './source-tags.js';
import { ResourceScope } from '../../core/resources.js';
import { isNativePokerTable } from '../../shared/poker-table-mode.js';
import { isShanheSeatPending } from '../../shared/shanhe-scenes.js';
import { isPokerReplayActive } from '../../shared/poker-replay-mode.js';
import { isNativeNodeVisibleOnStage } from '../../shared/native-tree.js';
import { read } from '../../shared/safe-read.js';
import { cachedNativeWindow } from '../../shared/window-cache.js';

export const SORT_INHIBITOR_SKILL = 0xde2;
export { REVEAL_COLUMN_LEVELS, REVEAL_OPACITY_LEVELS, nativeAnchor, revealColumns, revealOpacity,
  revealWindowClip, seatRevealAnchor } from '../../shared/card-reveals.js';

function ownUi(game) {
  try { return game.getSelfSeatUI?.() ?? game.getScene?.()?.SelfSeatUi ?? null; } catch { return null; }
}

export function sortHand(game, mode, { automatic = false } = {}) {
  const self = ownUi(game), container = self?.cardContainer, button = self?.sortCardBtn;
  if (!container || !Array.isArray(container.cardUis)) return false;
  if (isShanheSeatPending(game.getScene?.(), self)) return false;
  if (button?.enabled === false || button?._enabled === false || button?.disabled === true) return false;
  if (automatic && self?.seat?.HasSkill?.(SORT_INHIBITOR_SKILL)) return false;
  const cards = container.cardUis;
  const selected = new Map(cards.map(ui => [ui, ui.selected ?? ui.Selected]));
  if (mode === 'type') {
    if (typeof container.SortNormalCards !== 'function') return false;
    const seat = container.seat ?? container.Seat;
    if (typeof seat?.SortHandCardsCompare === 'function') {
      // Let the native operation retain its synchronization and special-skill
      // behavior, with our priority before its equipment / same-card ordering.
      const temporary = new ResourceScope();
      try {
        temporary.patch(seat, 'SortHandCardsCompare', original => function (a, b) {
          return compareHandTypes(a, b) || original.call(this, a, b);
        });
        container.SortNormalCards();
      } finally { temporary.dispose(); }
    } else {
      container.SortNormalCards();
      cards.sort((a, b) => compareHandTypes(a.Card, b.Card));
      if (Array.isArray(seat?.HandCards)) seat.HandCards.sort(compareHandTypes);
      for (const ui of cards) {
        if (typeof ui.clear === 'function' && typeof ui.Draw === 'function') { ui.clear(false); ui.Draw(container); }
      }
      container.invalidateLayoutHandCard?.();
    }
  } else {
    if (mode !== 'suit' && mode !== 'number') return false;
    const suitOrder = [3, 1, 4, 2];
    const value = ui => mode === 'number' ? Number(ui.Card?.CardNumber) || 0 :
      (suitOrder.includes(Number(ui.Card?.FlowerOnSeat)) ? suitOrder.indexOf(Number(ui.Card?.FlowerOnSeat)) : 4);
    cards.sort((a, b) => value(a) - value(b));
    if (Array.isArray(container.seat?.HandCards)) {
      const order = new Map(cards.map((ui, index) => [ui.Card, index]));
      container.seat.HandCards.sort((a, b) => (order.get(a) ?? cards.length) - (order.get(b) ?? cards.length));
    }
    // Match SortNormalCards: layout moves cards but does not reorder the
    // flat renderer's existing graphics commands. Reattach in sorted order.
    for (const ui of cards) {
      if (typeof ui.clear === 'function' && typeof ui.Draw === 'function') {
        ui.clear(false);
        ui.Draw(container);
      }
    }
    container.invalidateLayoutHandCard?.();
  }
  setHandGroupingMode(container, mode);
  for (const [ui, value] of selected) {
    if (value !== undefined && (ui.selected ?? ui.Selected) !== value) {
      if (typeof ui.setSelected === 'function') ui.setSelected(value);
      else if ('selected' in ui) ui.selected = value;
    }
  }
  return true;
}

function signature(container) {
  return (container?.cardUis || []).map(ui => ui.Card?.CardId ?? ui.Card?.cardId).sort((a, b) => a - b).join(',');
}

// The hand container is attached to the self-seat display tree. Position above
// its normal card row, to the right of the phase label, rather than at the
// native sort button on the far right. Convert both offsets with game scaling.
export function handSortAnchor(window, self) {
  try {
    const container = self?.cardContainer, rect = container?.HandCardRect;
    if (!container?.parent || !Number.isFinite(rect?.x) || !Number.isFinite(container.NORMAL_Y)) return null;
    const { x, y } = sortControlsOrigin(container);
    return nativeAnchor(window, container, x, y);
  } catch { return null; }
}

// GameScene repositions this attached native widget when the right panel is
// toggled. Following its bounds also handles game scale and canvas offsets.
export function roundInfoBounds(window, scene) {
  try {
    const round = scene?.gameRoundInfo;
    if (!round?.parent || !Number.isFinite(round.width) || !Number.isFinite(round.height) || round.width <= 0 || round.height <= 0) return null;
    const start = nativeAnchor(window, round), end = nativeAnchor(window, round, round.width, round.height);
    if (!start || !end || end.x <= start.x || end.y <= start.y) return null;
    return { x: start.x, y: start.y, width: end.x - start.x, height: end.y - start.y };
  } catch { return null; }
}

export function battleSettingsVisible(window, game, scene) {
  const stage = (window.Laya ?? window.laya)?.stage;
  if (!stage) return false;
  // The sound pane belongs to the top menu. The gear opens a cached window.
  const soundPane = read(() => scene.topMenu.soundUI);
  if (isNativeNodeVisibleOnStage(soundPane, stage)) return true;
  const settingsWindow = cachedNativeWindow(read(() => game.getDispatcher()), 'GameSettingWindow');
  return isNativeNodeVisibleOnStage(settingsWindow, stage);
}

export function createNativeEnhancements(ctx, overlay, makeCard, refreshSettings, readState = ctx.getState,
  { initialScene, readSource = createSourceReader(ctx) } = {}) {
  const { document, window, game, scope, settings } = ctx;
  const reveals = createBattleReveals(ctx, overlay);
  const labels = createSourceTags(ctx, overlay, readSource);
  const countdowns = createCountdowns(ctx);
  const skillCounts = createSkillCounts(ctx);
  const handGrouping = createHandGrouping(ctx);
  let ownedButton = null, original = null, previousSignature = '', lockedMode = settings.get('lockedSort', null);
  let disposed = false, restoreSelectionWindow = null, patchedSelectionPrototype = null;
  let lastScene = initialScene;
  const autoPlay = createShanheAutoPlay(ctx);
  const sortControls = createSortControls(ctx, {
    toggleAutoPlay: autoPlay.toggle,
    sort(mode) { if (!sortHand(game, mode)) ctx.notify?.('当前手牌暂不能整理'); },
    lock(mode) {
      lockedMode = lockedMode === mode ? null : mode;
      settings.set('lockedSort', lockedMode, true);
      if (lockedMode) sortHand(game, lockedMode, { automatic: true });
      refreshSettings?.();
    },
  });

  function releaseOriginal() {
    if (ownedButton && original && !ownedButton.destroyed) {
      if (ownedButton.alpha === 0) ownedButton.alpha = original.alpha;
      if (ownedButton.mouseEnabled === false) ownedButton.mouseEnabled = original.mouseEnabled;
    }
    ownedButton = null; original = null;
    previousSignature = '';
  }

  function updateSelectionOrder() {
    if (!settings.get('handSort', true)) {
      restoreSelectionWindow?.(); restoreSelectionWindow = null; patchedSelectionPrototype = null;
      return;
    }
    let proto;
    try { proto = game.getClass?.('SelectCardWindow')?.prototype; } catch { return; }
    if (!proto || proto === patchedSelectionPrototype || typeof proto.createCardUis !== 'function' || !scope.patch) return;
    restoreSelectionWindow?.();
    patchedSelectionPrototype = proto;
    restoreSelectionWindow = scope.patch(proto, 'createCardUis', originalMethod => function (cards, ...args) {
      if (!Array.isArray(cards)) return originalMethod.call(this, cards, ...args);
      const current = ownUi(game)?.cardContainer?.cardUis || [];
      const order = new Map(current.map((ui, index) => [ui.Card?.CardId, index]));
      const local = cards.filter(item => order.has(item?.CardId)).sort((a, b) => order.get(a.CardId) - order.get(b.CardId));
      let index = 0;
      return originalMethod.call(this, cards.map(item => order.has(item?.CardId) ? local[index++] : item), ...args);
    });
  }

  function update(allowAutoPlay = false, readHands = indexHandCards) {
    if (disposed) return;
    const state = readState();
    if (!state) return;
    if (state.active) {
      try { lastScene = game.getScene?.() ?? null; } catch { lastScene = null; }
    }
    const scene = lastScene;
    const pokerTable = isNativePokerTable(scene);
    const pokerHands = pokerTable && !isPokerReplayActive(document) ? ctx.pokerTableCards?.read(scene) : null;
    const active = state.active && !pokerTable;
    const self = (active || pokerHands) && scene ? scene.SelfSeatUi ?? scene.selfSeatUI ?? ownUi(game) : null;
    const pendingSeat = active && isShanheSeatPending(scene, self);
    const autoPlayMode = pendingSeat ? null : autoPlay.sync(scene, active ? self : null, state);
    // A locked sort detaches and redraws native cards. Keep the original
    // controls and order until the seat has its own general and portrait.
    if (!active || pendingSeat) {
      labels.clear();
      skillCounts.clear(); sortControls.hide(); handGrouping.detach(); releaseOriginal();
      restoreSelectionWindow?.(); restoreSelectionWindow = null; patchedSelectionPrototype = null;
      if (!pokerHands && !pendingSeat) {
        reveals.clear();
        countdowns.clear();
        return;
      }
    }
    // Loading and lobby screens have no card overlays to position. Discovering
    // seats there repeatedly can scan thousands of native UI nodes each tick.
    let seats = [];
    try { seats = pokerHands ? scene.seatContainer?.seatUIs
      : game.getSeatUIs?.() ?? game.getScene?.()?.seatContainer?.seatUIs; } catch { /* Scene may be tearing down. */ }
    if (!Array.isArray(seats)) seats = [];
    const fourColors = settings.get('fourColors', false);
    const describe = id => {
      const record = state.cards[id];
      return [id, cardNotes(record), readSource(state, id)?.detail, record.locations.map(location => {
        const owner = Number(location.split(':')[1]);
        return [location, owner < 255 ? seatLabel(state, owner) : null];
      })];
    };
    let hands;
    reveals.update(seats, self, (ui, seatId) => {
      // Allow an earlier installed poker package to keep publishing confirmed cards.
      if (pokerHands) return pokerRevealedHand(ctx, ui, seatId, pokerHands.find(row => row.seat === seatId)?.cards);
      if (seatId === state.selfSeatId || state.seats[seatId]?.dead) return null;
      hands ??= readHands(state);
      const known = hands.get(zoneKey(5, seatId))?.known ?? [];
      const possible = observedHandCandidates(state, seatId, hands);
      if (!known.length && !possible.length) return null;
      return { count: known.length + possible.length,
        label: `${seatLabel(state, seatId)}手牌：确定有 ${known.length} 张，可能有 ${possible.length} 张`,
        signature: JSON.stringify([state.sessionId, fourColors, known.map(describe), possible.map(describe)]),
        render: () => [...known.map(id => makeCard(id, false, true, true)), ...possible.map(id => makeCard(id, true, true, true))],
      };
    }, pokerHands ? scene : undefined);
    countdowns.update([...new Set([self, ...seats].filter(Boolean))], settings.get('countdown', true), { poker: pokerTable });
    if (!active || pendingSeat) return;
    skillCounts.update(self, state, settings.get('skillCounts', true));
    labels.update(self, state);
    updateSelectionOrder();
    handGrouping.update(settings.get('handSort', true) ? self?.cardContainer : null);
    const button = self?.sortCardBtn;
    const anchor = settings.get('handSort', true) ? handSortAnchor(window, self) : null;
    const canReplaceSort = button && button.enabled !== false && button._enabled !== false && button.disabled !== true;
    if (!anchor || (!canReplaceSort && !autoPlayMode) || !sortControls.update(self.cardContainer, lockedMode, autoPlayMode)) {
      sortControls.hide(); releaseOriginal(); return;
    }
    if (!canReplaceSort || !sortControls.visible) releaseOriginal();
    else if (button !== ownedButton) {
      releaseOriginal(); ownedButton = button;
      original = { alpha: button.alpha ?? 1, mouseEnabled: button.mouseEnabled ?? true };
    }
    if (ownedButton) { button.alpha = 0; button.mouseEnabled = false; }
    const nextSignature = signature(self.cardContainer);
    // Sorting detaches and redraws flat card faces. Keep the previous
    // signature until the game has released the card under the pointer.
    if (nextSignature !== previousSignature && !self.cardContainer.dragCardUi && !self.cardContainer.dragIng) {
      if (lockedMode) sortHand(game, lockedMode, { automatic: true });
      previousSignature = nextSignature;
    }
    if (allowAutoPlay) autoPlay.update({ scene, self, state });
  }
  scope.interval(() => update(true), 250);
  const sceneUnsubscribe = game.onSceneChange?.(scene => { lastScene = scene; update(); });
  if (typeof sceneUnsubscribe === 'function') scope.add(sceneUnsubscribe);
  update();
  return { update, dispose() {
    if (disposed) return;
    disposed = true; countdowns.dispose(); skillCounts.dispose(); sortControls.dispose(); handGrouping.dispose(); releaseOriginal(); restoreSelectionWindow?.();
    reveals.dispose(); labels.dispose();
  } };
}
