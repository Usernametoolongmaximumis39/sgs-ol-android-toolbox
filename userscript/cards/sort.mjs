import { ResourceScope } from '@toolbox/src/core/resources.js';
import { createHandGrouping, setHandGroupingMode } from '@toolbox/src/plugins/cards/hand-groups.js';
import { compareHandTypes } from '@toolbox/src/plugins/cards/hand-order.js';
import { SORT_INHIBITOR_SKILL } from '@toolbox/src/plugins/cards/native.js';

const MODES = { type: '类型', suit: '花色', number: '点数' };
const STORAGE_KEY = 'sgs-android-toolbox:remake:hand-order:v1';
const SUIT_ORDER = [3, 1, 4, 2];
const PRESS_MS = 420;
const ORDER = Object.keys(MODES);

function readPreferences(win) {
  try {
    const saved = JSON.parse(win.localStorage.getItem(STORAGE_KEY));
    if (saved?.locked === true && Object.hasOwn(MODES, saved.mode)) return { mode: saved.mode, locked: true };
  } catch { /* Storage may be unavailable in a restricted browser. */ }
  return { mode: 'type', locked: false };
}

function suitKey(card) {
  const rank = SUIT_ORDER.indexOf(Number(card?.FlowerOnSeat ?? card?.CardFlower));
  return rank < 0 ? SUIT_ORDER.length : rank;
}

function compareMode(mode, a, b) {
  if (mode === 'type') return compareHandTypes(a, b);
  if (mode === 'suit') return suitKey(a) - suitKey(b);
  return (Number(a?.CardNumber) || 0) - (Number(b?.CardNumber) || 0);
}

// Keep native hand/card UI sorting, selection, layout and server synchronization.
// The replacement comparator lives only for the duration of this one operation.
export function sortRemakeHand(container, mode) {
  const seat = container?.seat, uis = container?.cardUis;
  if (!Array.isArray(uis) || uis.length < 2 || uis.some(ui => !ui?.Card) || typeof seat?.SortHandCardsCompare !== 'function' ||
      typeof container.SortNormalCards !== 'function') return false;
  const original = seat.SortHandCardsCompare;
  const compare = (a, b) => a && b ? compareMode(mode, a, b) || original.call(seat, a, b) : 0;
  if (uis.every((ui, i) => !i || compare(uis[i - 1].Card, ui.Card) <= 0)) {
    if (mode !== 'type' && container._sortHand) container.SortHand = false;
    return true;
  }
  const transaction = new ResourceScope();
  try {
    transaction.patch(seat, 'SortHandCardsCompare', () => compare);
    // The game's all-one-type path reverses alternating sorts, separately for the seat and card UIs.
    if (typeof seat.SortSameTypeHandCardsCompare === 'function') transaction.patch(seat, 'SortSameTypeHandCardsCompare', () => compare);
    if (typeof container.SortSameTypeHandCardsCompare === 'function') transaction.patch(container, 'SortSameTypeHandCardsCompare',
      () => (a, b) => compare(a.Card, b.Card));
    container.SortNormalCards();
    if (mode !== 'type' && 'SortHand' in container) container.SortHand = false;
  } finally {
    transaction.dispose();
  }
  return true;
}

export function createHandSort(runtime) {
  const { window } = runtime, laya = window.Laya, stage = laya.stage;
  const preferences = readPreferences(window);
  const groups = createHandGrouping({
    window, scope: runtime.scope, settings: { get: () => runtime.enabled('handGroups') },
    ui: { nativeTheme: { palette: { accent: '#ffe197', bg: '#312315', border: '#bea36b' }, watch: () => () => {} } },
  });
  let binding = null;

  function save() {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences)); } catch { /* Keep the in-session mode. */ }
  }

  function detach() {
    groups.detach();
    binding?.dispose();
    binding = null;
  }

  function attach(self, container, button) {
    const events = [], nativeHandler = self.sortCardHandler;
    let press, suppressClick = false, previousCards, restoreLabel;
    let applied = preferences.locked, grouped = false;
    if (!applied) preferences.mode = 'type';
    const on = (target, event, listener) => events.push(runtime.on(target, event, listener));
    const canSort = () => !container.dragCardUi && !container.dragIng &&
      !button.destroyed && button.visible !== false && button.enabled !== false &&
      button._enabled !== false && self.enableSortBtn !== false && container.seat?.CanViewHandCard !== false &&
      runtime.game?.CanOperationInGame?.() !== false && !runtime.game?.IsViewerOrReplay?.();
    const cardsKey = () => container.cardUis?.map(ui => ui?.Card?.CardId).join(',');
    function sort(automatic = false) {
      if (!canSort() || automatic && self.seat?.HasSkill?.(SORT_INHIBITOR_SKILL)) return;
      if (sortRemakeHand(container, preferences.mode)) {
        setHandGroupingMode(container, preferences.mode);
        previousCards = cardsKey();
      }
    }
    function updateLabel() {
      if (!('label' in button) || !(button.width > 0 && button.height > 0)) return;
      if (!restoreLabel) {
        const { label, labelUnderline, skins, width, height } = button;
        const colors = button._labelColors?.join(',');
        const fontSize = button._labelFontSize ?? button.labelSize;
        // The remake toolbar draws 牌序 as part of the button texture.
        const bakedLabel = skins?.[0] === 'gameview_tool_btn_sort';
        if (bakedLabel) {
          button.InitSkin('seatui_btns_cancel', 'seatui_btns_cancel', 'seatui_btns_cancel', 'seatui_btns_cancel_gray');
          button.size(width, height);
          button.labelSize = Math.round(Math.min(height * 0.47, width * 0.36));
        }
        restoreLabel = () => {
          if (bakedLabel) {
            button.InitSkin(...skins);
            button.size(width, height);
            if (fontSize != null) button.labelSize = fontSize;
          }
          button.label = label;
          if (colors) button.labelColors = colors;
          if (labelUnderline != null) button.labelUnderline = labelUnderline;
        };
      }
      const color = preferences.locked ? '#adf3d9' : '#e4d5a0';
      button.label = MODES[preferences.mode];
      button.labelColors = [color, color, color, '#b9af9b', color].join(',');
      if ('labelUnderline' in button) button.labelUnderline = preferences.locked;
    }
    const prompt = message => runtime.dispatcher?.ShowTextPrompt?.(message);
    function stopPress() { window.clearTimeout(press); press = undefined; }
    button.off(laya.Event.CLICK, self, nativeHandler);
    on(button, laya.Event.MOUSE_DOWN, () => {
      stopPress();
      suppressClick = false;
      if (!canSort()) return;
      press = window.setTimeout(() => {
        if (!canSort()) return;
        suppressClick = true;
        preferences.locked = !preferences.locked;
        applied = true;
        save();
        if (preferences.locked) sort(true);
        updateLabel();
        prompt(preferences.locked ? `已锁定按${MODES[preferences.mode]}理牌` : '已解除理牌锁定');
      }, PRESS_MS);
    });
    on(button, laya.Event.MOUSE_OUT, stopPress);
    on(button, laya.Event.MOUSE_UP, stopPress);
    on(stage, laya.Event.MOUSE_UP, stopPress);
    on(button, laya.Event.CLICK, event => {
      stopPress();
      if (!canSort()) return;
      event?.stopPropagation?.();
      if (suppressClick) { suppressClick = false; return; }
      if (applied && !preferences.locked) preferences.mode = ORDER[(ORDER.indexOf(preferences.mode) + 1) % ORDER.length];
      applied = true;
      sort();
      updateLabel();
      prompt(`按${MODES[preferences.mode]}理牌${preferences.locked ? '（已锁定）' : ''}`);
    });
    return { button, container, sync() {
      const enabled = runtime.enabled('handGroups');
      if (enabled !== grouped) {
        grouped = enabled;
        groups.update(enabled ? container : null);
        if (enabled && applied) setHandGroupingMode(container, preferences.mode);
      }
      if (applied && !restoreLabel) updateLabel();
      if (preferences.locked && cardsKey() !== previousCards) sort(true);
    }, dispose() {
      stopPress();
      events.reverse().forEach(off => off());
      if (!button.destroyed) {
        restoreLabel?.();
        button.on(laya.Event.CLICK, self, nativeHandler);
      }
    } };
  }

  return { update(scene) {
    const self = runtime.enabled('handSort') ? scene?.SelfSeatUi : null;
    const button = self?.sortCardBtn, container = self?.cardContainer;
    if (binding && (binding.button !== button || binding.container !== container || button?.destroyed)) detach();
    if (!binding && button && !button.destroyed && typeof button.off === 'function' &&
        typeof self.sortCardHandler === 'function' && typeof container?.SortNormalCards === 'function' &&
        typeof container.seat?.SortHandCardsCompare === 'function') binding = attach(self, container, button);
    binding?.sync();
  }, dispose: detach };
}
