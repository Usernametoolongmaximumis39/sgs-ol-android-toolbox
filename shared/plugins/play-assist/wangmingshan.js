import { ResourceScope } from '../../core/resources.js';
import { read } from '../../shared/safe-read.js';

const TANQUE = 3433;
const rank = n => Number.isInteger(n) && n >= 1 && n <= 13;
const visible = node => node && !node.destroyed && node.visible !== false && node._visible !== false && node.alpha !== 0;

// TanQue.UpdateRoleDataResponse writes the last rank to DATA_TANQUE, or
// zero when the chain breaks. Never recover a previous rank from materials.
function lastRank(self) {
  const seat = self.seat;
  const states = seat.SeatStateDic;
  // GetSeatState can create missing entries. With the native dictionary,
  // skip both allocation and the skill scan for unrelated generals.
  if (states?.getNumberKey) {
    const value = states.getNumberKey(TANQUE)?.Value;
    return rank(value) && seat.HasSkill(TANQUE) ? value : undefined;
  }
  if (seat.HasSkill?.(TANQUE)) return seat.GetSeatState(TANQUE)?.Value;
}

function row(ui) {
  const face = ui?.isFlat ? ui.textureContainer : ui;
  if (!visible(ui) || !visible(face)) return;
  const x = ui.isFlat ? face.renderX : ui.x;
  const scale = (ui.isFlat ? face.renderScaleX : ui.scaleX) || 1;
  return { ui, face, x, scale };
}

function draw({ ui, button }, difference, available) {
  // Keep the label against the suit column, away from the portrait.
  const narrow = available < 32;
  const width = narrow ? Math.max(17, Math.min(21, Math.floor(available) - 1)) : difference < 10 ? 24 : 30;
  const flower = ui.bmpFlower;
  const bottom = flower?.y + flower?.height;
  const belowSuit = visible(flower) && Number.isFinite(bottom) && bottom > 0 ? Math.ceil(bottom) + 2 : 38;
  const blocked = [ui.cardTagBtn, ui.cardTagBtn2, ui.cardTagBtn3, ui.macthCardTagTex, ui.macthCardTagTex2,
    ui.bmpName, ui.bmpNormalName].some(tag => visible(tag) && (tag.x ?? 0) < width + 2 &&
      tag.y < belowSuit + button.height + 1 && tag.y + (tag.height || 23) > belowSuit - 1);
  const label = (narrow ? '' : '差') + difference;
  if (button.label !== label) button.label = label;
  if (button.width !== width) button.width = width;
  const y = blocked ? 2 - button.height : belowSuit;
  if (button.y !== y) button.y = y;
  const show = available >= width + 1;
  if (button.visible !== show) button.visible = show;
}

export function createWangmingshanDisplay() {
  const tags = new Map();
  function drop(ui) {
    const entry = tags.get(ui);
    if (!entry) return;
    tags.delete(ui);
    entry.scope.dispose();
    const { button, face } = entry;
    if (button.destroyed) return;
    read(() => { button.visible = false; });
    read(() => face.removeDrawChild(button));
    if (!button.destroyed && !button.parentContainer) read(() => button.destroy?.(true));
  }
  function clear() { for (const ui of tags.keys()) drop(ui); }

  function attach(ui, face, card) {
    if (typeof face.removeDrawChild !== 'function' || typeof ui.addDrawChild !== 'function') return;
    // AddCardTag would replace the game's temporary status. Use a separate
    // native tag, outside both the card model and the game's tag slots.
    const button = ui.getCardTagBtn?.();
    if (!button || button.destroyed || [ui.cardTagBtn, ui.cardTagBtn2, ui.cardTagBtn3].includes(button)) return;
    const scope = new ResourceScope(), entry = { ui, face, card, button, scope };
    tags.set(ui, entry);
    button.name = 'sgs-toolbox-tanque';
    button.visible = false;
    button.mouseEnabled = false;
    button.UseColorFilter = true;
    button.enabled = false;
    button.labelFont = 'Microsoft YaHei';
    button.labelSize = 11;
    button.sizeGrid = '6,6,6,6';
    button.x = 1;
    button.height = 16;
    if (button.background) {
      button.background.alpha = .85;
      button.background.mouseEnabled = false;
      button.background.ButtonMode = false;
    }
    ui.addDrawChild(button);
    // CardUI instances are pooled. Clear before recycling, including a
    // direct Card assignment that only rebinds the native tooltip.
    for (const key of ['Clear', 'changeToolTip']) if (typeof ui[key] === 'function') {
      scope.patch(ui, key, original => function (...args) {
        if (this === ui && (key === 'Clear' || read(() => ui.Card) !== card)) drop(ui);
        return Reflect.apply(original, this, args);
      });
    }
    return entry;
  }

  function update(self) {
    const hand = self?.cardContainer;
    const last = hand && read(() => lastRank(self));
    if (!rank(last) || !visible(hand) || !Array.isArray(hand.cardUis)) return clear();
    const rows = hand.cardUis.map(ui => read(() => row(ui))).filter(Boolean).sort((a, b) => a.x - b.x);
    const live = new Set();
    for (const [i, { ui, face, x, scale }] of rows.entries()) {
      try {
        const card = ui.Card;
        if (!card || card.IsVirtualCard || card.IsEmpty || card.Equipped || ui.IsPokerCardFace ||
            card.visible === false || ui.bmpFace?.visible === false || !rank(card.CardNumber)) continue;
        let entry = tags.get(ui);
        if (entry && (entry.card !== card || entry.face !== face || entry.button.destroyed)) {
          drop(ui); entry = null;
        }
        entry ??= attach(ui, face, card);
        if (!entry) continue;
        const gap = (rows[i + 1]?.x - x) / scale;
        draw(entry, Math.abs(card.CardNumber - last), Number.isFinite(gap) ? gap : ui.width || 93);
        live.add(ui);
      } catch { drop(ui); }
    }
    for (const ui of tags.keys()) if (!live.has(ui)) drop(ui);
  }
  return { update, clear };
}
