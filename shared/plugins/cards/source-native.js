import { ResourceScope } from '../../core/resources.js';
import { read } from '../../shared/safe-read.js';

// These are layout inputs only. Never add to TagArr1, replace a native label,
// or use AddCardTag, which would displace the game's single temporary status.
const STATUS = ['cardTagBtn', 'cardTagBtn2', 'cardTagBtn3', 'macthCardTagTex', 'macthCardTagTex2',
  'cardImgLabel', 'changeCardTxt', 'changeSkillTxt', 'luckyNumLabel'];
export const SOURCE_HEIGHT = 16;

export function sourcePlacement(ui, available, height, width, markerHeight) {
  if (![available, height, width, markerHeight].every(Number.isFinite) ||
      height < 82 || markerHeight < 10 || width > available - 3) return null;
  const verticalTitle = Array.from(ui.Card?.CardName || '').length;
  const floor = Math.max(62, 46 + 17 * Math.min(6, verticalTitle));
  // The bottom line can carry the card type, including on custom faces.
  let bottom = height - 22;
  const occupied = [];
  for (const key of STATUS) {
    const label = ui[key];
    if (!label || label.destroyed || label.visible === false || label._visible === false) continue;
    if (!Number.isFinite(label.y)) return null;
    const x = Number(label.x) || 0;
    occupied.push({ x, right: x + (Number(label.width) || available),
      top: label.y, bottom: label.y + (Number(label.height) || markerHeight) });
  }
  // Find a free strip above the native stack. A very long vertical card title
  // can share the row if there is enough width on its right.
  for (let i = 0; i <= occupied.length; i++) {
    const y = Math.floor(bottom - markerHeight);
    const x = y >= floor ? 2 : 34;
    if (y < 36 || x + width + 1 > available) return null;
    const next = occupied.find(box => box.x < x + width + 1 && box.right + 1 > x &&
      box.top < bottom + 2 && box.bottom + 2 > y);
    if (!next) return { x, y };
    bottom = next.top - 2;
  }
  return null;
}

export function sourceCaption({ brief, compact, general }, available) {
  // Never turn a long skill name into the name of a different skill.
  if (!Number.isFinite(available)) return null;
  const font = available >= 42 ? 11 : 10;
  const limit = Math.min(general ? 6 : 3, Math.floor((available - 9) / font) - 1);
  if (limit < 2) return null;
  const name = Array.from(brief);
  const text = name.length > limit && compact ? Array.from(compact) : name;
  if (limit === 2 && text.length > limit) return null;
  const label = '←' + (text.length > limit ? text.slice(0, limit - 1).join('') + '…' : text.join(''));
  return { label, font, width: font * Array.from(label).length + 6 };
}

// A face can have room for the arrow even when the skill name would be
// covered by the next card. The full explanation stays on the native tip.
export function sourceMarker(ui, source, available, height, measure) {
  const fit = caption => {
    if (!caption) return null;
    // Check the free strip before touching the native text field so that
    // an arrow under a stack of official tags stays stable on every poll.
    let place = sourcePlacement(ui, available, height, caption.width, SOURCE_HEIGHT);
    if (!place) return null;
    const width = Math.max(caption.width, measure?.(caption) || 0);
    if (width > caption.width) place = sourcePlacement(ui, available, height, width, SOURCE_HEIGHT);
    return place && { ...caption, width, ...place };
  };
  return fit(sourceCaption(source, available)) || fit({ label: '←', font: 11, width: 17 });
}

export function sourceFaceId(ui) {
  const card = ui.Card;
  if (ui.IsPokerCardFace === true || card?.IsVirtualCard === true || card?.IsEmpty === true ||
      card?.visible === false || ui.bmpFace?.visible === false) return null;
  return Number(card?.CardId ?? card?.cardId);
}

function sameCard(entry) {
  const { ui, id, container } = entry;
  return !ui.destroyed && ui.visible !== false && ui._visible !== false && ui.alpha !== 0 &&
    (!container || container === ui.textureContainer && !container.destroyed && container.visible !== false) &&
    sourceFaceId(ui) === id;
}

function detachTip(entry) {
  entry.tipScope?.dispose();
  entry.tipScope = null;
  entry.tipTarget = null;
  entry.tipWrapper = null;
  clearDetail(entry);
}

// Laya HTMLDivElement has a write-only innerHTML accessor in some clients.
const content = field => field.innerHTML ?? field._innerHTML;

function clearDetail(entry) {
  const last = entry.lastTip;
  entry.lastTip = null;
  if (!last) return;
  read(() => {
    const { tip, field, line } = last;
    // An already reused tooltip belongs to the new operation, not to us.
    if (tip.destroyed || field.destroyed || !tip.hasOperation || tip.operationText !== field || content(field) !== line) return;
    field.innerHTML = '';
    tip.hasOperation = false;
    tip.layoutUI();
  });
}

function appendDetail(entry, tip) {
  if (!tip || !sameCard(entry) || !entry.source || tip.destroyed || tip.hasOperation !== false ||
      tip.rogueEquipTxt?.visible || typeof tip.layoutUI !== 'function') return;
  const field = tip.operationText;
  if (!field || field.destroyed || content(field) !== '' || field.text) return;
  // Operation text is an HTML field. No nickname or config value is markup.
  const line = entry.source.detail.replace(/&/g, '＆').replace(/</g, '＜').replace(/>/g, '＞');
  if (!line || line.length > 100) return;
  clearDetail(entry);
  try {
    field.innerHTML = line;
    tip.hasOperation = true;
    tip.layoutUI();
    entry.lastTip = { tip, field, line };
  } catch {
    read(() => { field.innerHTML = ''; tip.hasOperation = false; tip.layoutUI(); });
  }
}

function syncTip(entry) {
  const { ui } = entry;
  const target = ui.isFlat ? ui.bmpFace : ui;
  if (entry.tipTarget === target && target && target.toolTip === entry.tipWrapper) return;
  detachTip(entry);
  // Both native variants bind showTipHandler before the card is first drawn.
  // Wrap only the existing callback slot. Setting ToolTip would also attach
  // mouse listeners and enable a disabled card's input.
  if (!target || target.destroyed || !Object.getOwnPropertyDescriptor(target, 'toolTip')?.writable ||
      typeof target.toolTip !== 'function' || target.ToolTip !== target.toolTip) return;
  const scope = entry.tipScope = new ResourceScope();
  scope.patch(target, 'toolTip', original => function (...args) {
    const tip = Reflect.apply(original, this, args);
    read(() => appendDetail(entry, tip));
    return tip;
  });
  entry.tipTarget = target;
  entry.tipWrapper = target.toolTip;
}

function draw(entry) {
  const { ui, button, source, available, height, stroke } = entry;
  if (!button || button.destroyed) return;
  if (!sameCard(entry) || !source) { button.visible = false; return; }
  if (entry.ink !== stroke) {
    button.strokeColors = [stroke, stroke, stroke, stroke].join(',');
    entry.ink = stroke;
  }
  const placement = sourceMarker(ui, source, available, height, ({ label, font }) => {
    if (entry.label !== label || entry.font !== font) {
      button.labelSize = font;
      button.label = label;
      ui.resetTagSize(button);
      entry.label = label;
      entry.font = font;
    }
    // resetTagSize leaves 20px for the official ribbon. Our neutral badge
    // needs only a small inset on either side of the actual glyphs.
    return Math.ceil(Number(button.labelWidth) || 0) + 4;
  });
  if (!placement) { button.visible = false; return; }
  if (button.width !== placement.width) button.width = placement.width;
  if (button.height !== SOURCE_HEIGHT) button.height = SOURCE_HEIGHT;
  if (button.x !== placement.x) button.x = placement.x;
  if (button.y !== placement.y) button.y = placement.y;
  if (!button.visible) button.visible = true;
}

function release(entry) {
  const { ui, button, container } = entry;
  entry.source = null;
  entry.scope.dispose();
  detachTip(entry);
  if (!button || button.destroyed) return;
  read(() => { button.visible = false; });
  read(() => {
    if (container && container !== ui.textureContainer) container.removeDrawChild(button);
    else ui.removeDrawChild(button);
  });
  read(() => { if (!button.destroyed && !button.parentContainer) button.destroy?.(true); });
}

export function nativeTagSupported(ui) {
  return typeof ui.getCardTagBtn === 'function' && typeof ui.resetTagSize === 'function' &&
    typeof ui.addDrawChild === 'function' && typeof ui.removeDrawChild === 'function';
}

function attach(entry, drop) {
  const { ui, scope } = entry;
  const button = ui.getCardTagBtn();
  if (!button || button.destroyed || [ui.cardTagBtn, ui.cardTagBtn2, ui.cardTagBtn3].includes(button))
    throw Error('没有独立的原生牌签');
  entry.button = button;
  button.visible = false;
  button.name = 'sgs-toolbox-card-source';
  button.mouseEnabled = false;
  button.UseColorFilter = true;
  button.enabled = false;
  button.sizeGrid = '6,6,6,6';
  button.labelColors = '#C2DED9,#C2DED9,#C2DED9,#C2DED9';
  button.labelFont = 'Microsoft YaHei';
  button.labelStroke = .5;
  button.labelBold = false;
  if (button.background) {
    button.background.Gray = true;
    button.background.alpha = .8;
    button.background.mouseEnabled = false;
    button.background.ButtonMode = false;
  }
  ui.addDrawChild(button);
  // The client reuses the same physical CardUI. Remove our own node before
  // recycling, and follow official tag changes without waiting for the poll.
  if (typeof ui.Clear === 'function') scope.patch(ui, 'Clear', original => function (...args) {
    if (this === ui) read(drop);
    return Reflect.apply(original, this, args);
  });
  // A direct Card replacement (without an intervening Clear) also rebinds
  // the game's tooltip. Never leave the old badge on the recycled face.
  if (typeof ui.changeToolTip === 'function') scope.patch(ui, 'changeToolTip', original => function (...args) {
    const result = Reflect.apply(original, this, args);
    if (this === ui && !scope.closed) read(() => sameCard(entry) ? syncTip(entry) : drop());
    return result;
  });
  if (typeof ui.layoutTagUI === 'function') scope.patch(ui, 'layoutTagUI', original => function (...args) {
    const result = Reflect.apply(original, this, args);
    if (this === ui) read(() => sameCard(entry) ? draw(entry) : drop());
    return result;
  });
}

export function createNativeTags() {
  const entries = new Map();
  function drop(ui) {
    const entry = entries.get(ui);
    if (!entry) return;
    entries.delete(ui);
    release(entry);
  }
  return {
    update(ui, id, source, available, height, stroke) {
      const container = ui.isFlat ? ui.textureContainer : null;
      let entry = entries.get(ui);
      if (entry && (entry.id !== id || entry.container !== container || entry.button.destroyed)) {
        drop(ui); entry = null;
      }
      try {
        if (!entry) {
          entry = { ui, id, scope: new ResourceScope(), container };
          entries.set(ui, entry);
          attach(entry, () => drop(ui));
        }
        if (entry.source?.detail !== source.detail) clearDetail(entry);
        Object.assign(entry, { source, available, height, stroke });
        read(() => syncTip(entry));
        draw(entry);
      } catch { drop(ui); }
    },
    prune(live) { for (const ui of entries.keys()) if (!live?.has(ui)) drop(ui); },
  };
}
