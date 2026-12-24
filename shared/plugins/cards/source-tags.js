import { nativeSeatId, nativeSeatOccupied } from '../../core/seat.js';
import { read } from '../../shared/safe-read.js';
import { nativeAnchor, nativeWindowClip } from '../../shared/card-reveals.js';
import { createNativeTags, nativeTagSupported, sourceFaceId, sourceMarker, SOURCE_HEIGHT } from './source-native.js';

const visible = ui => ui && !ui.destroyed && ui.visible !== false && ui._visible !== false &&
  ui.drawed !== false && ui.renderVisible !== false && ui.alpha !== 0;
const positive = value => Number.isFinite(value) && value > 0;
const occluders = ['CheckSeatCardWindow', 'SelectCardWindow', 'PopUpWindow', 'GameSettingWindow', 'ActivityWindow', 'TaskWindow'];

// A flat controller's own localToGlobal is not a displayed position. Use the
// actual render Sprite and its offsets, including any per-card scale.
export function handSourceAnchor(window, ui, x = 4, y = 3) {
  try {
    if (!visible(ui)) return null;
    const face = ui.isFlat ? ui.textureContainer : ui;
    if (!visible(face)) return null;
    if (face.render && typeof face.render !== 'function') {
      if (![face.renderX, face.renderY].every(Number.isFinite)) return null;
      return nativeAnchor(window, face.render, face.renderX + x * (face.renderScaleX ?? 1), face.renderY + y * (face.renderScaleY ?? 1));
    }
    return face.parent ? nativeAnchor(window, face, x, y) : null;
  } catch { return null; }
}

function row(ui, size) {
  if (!visible(ui)) return null;
  const face = ui.isFlat ? ui.textureContainer : ui;
  if (!visible(face) || ui.isFlat && !face.render) return null;
  const flat = face.render && typeof face.render !== 'function';
  const scale = flat ? face.renderScaleX ?? 1 : face.scaleX ?? 1;
  if (!positive(scale)) return null;
  // A face-down or virtual card still takes up its space in a crowded hand.
  const id = sourceFaceId(ui);
  const x = flat ? face.renderX : face.x;
  const width = ui.width || size?.width || face.renderWidth / scale;
  const height = ui.height || size?.height || face.renderHeight / (face.renderScaleY ?? 1);
  return { ui, id, x, scale, width, height };
}

// Older renderers lack a separate native tag factory. Keep their established
// read-only overlay, projected from the same non-overlapping area of each card.
function projection(window, card, source, available) {
  const { ui, width, height } = card;
  const sized = positive(width) && positive(height);
  const place = sized && sourceMarker(ui, source, available, height);
  if (sized && !place) return null;
  const anchor = handSourceAnchor(window, ui, place?.x ?? 4, place?.y ?? 3);
  if (!anchor || anchor.x < 0 || anchor.y < 0 || anchor.x > window.innerWidth - 24 || anchor.y > window.innerHeight - 14) return null;
  const item = { text: place ? place.label : source.text, title: source.detail, left: anchor.x + 'px', top: anchor.y + 'px' };
  if (sized) {
    const edge = handSourceAnchor(window, ui, available - 1, place.y + SOURCE_HEIGHT);
    if (!edge || edge.x - anchor.x < 15 || edge.y - anchor.y < 11) return null;
    item.maxWidth = Math.floor(edge.x - anchor.x) + 'px';
    item.fontSize = Math.max(9, Math.min(place.font, Math.floor((edge.y - anchor.y) * .7))) + 'px';
  }
  return item;
}

export function createSourceTags(ctx, overlay, readSource) {
  const { document, window, game } = ctx;
  const tags = createNativeTags();
  const layer = overlay && document.createElement('div');
  if (layer) {
    layer.className = 'sgs-card-label-layer';
    overlay.append(layer);
  }
  let signature;
  function clear() {
    tags.prune();
    if (signature) layer.replaceChildren();
    signature = '';
  }
  function update(self, state) {
    const container = self?.cardContainer;
    const who = nativeSeatId(self);
    if (!state.origins || !ctx.settings.get('labels', true) || state.selfSeatId == null ||
        !Object.values(state.origins).some(entry => entry.holder === state.selfSeatId) ||
        !visible(self) || !visible(container) || !nativeSeatOccupied(self) || who != null && who !== state.selfSeatId ||
        !Array.isArray(container.cardUis) || !container.cardUis.length) { clear(); return; }
    const rows = [], ids = new Set(), duplicate = new Set(), live = new Set(), fallback = [];
    const size = container.CardUiSize ?? container.cardUiSize;
    for (const ui of container.cardUis) {
      const card = read(() => row(ui, size));
      if (!card) continue;
      if (ids.has(card.id)) duplicate.add(card.id);
      ids.add(card.id);
      rows.push(card);
    }
    rows.sort((a, b) => a.x - b.x);
    const palette = ctx.ui.nativeTheme?.palette;
    const stroke = typeof palette?.shadow === 'string' && parseInt(palette.shadow.slice(1), 16) < 0x888888 ? palette.shadow : '#132625';
    for (let i = 0; i < rows.length; i++) {
      const card = rows[i], { ui, id, x, width, height, scale } = card;
      if (state.origins[id]?.holder !== state.selfSeatId || duplicate.has(id)) continue;
      const source = readSource(state, id);
      if (!source) continue;
      const gap = rows[i + 1]?.x - x;
      const available = Math.floor(Number.isFinite(gap) ? Math.min(width, gap / scale) : width);
      if (read(() => nativeTagSupported(ui))) {
        tags.update(ui, id, source, available, height, stroke);
        live.add(ui);
      } else if (layer && !container.dragIng && !container.dragCardUi && !container.switchIng) {
        const item = read(() => projection(window, card, source, available));
        if (item) fallback.push(item);
      }
    }
    tags.prune(live);
    if (!layer) return;
    const clip = fallback.length ? nativeWindowClip(window, game, occluders, 0, 0) : '';
    const key = fallback.length ? JSON.stringify([fallback, clip]) : '';
    if (key === signature) return;
    signature = key;
    layer.style.clipPath = clip;
    layer.replaceChildren(...fallback.map(({ text, title, ...css }) => {
      const label = document.createElement('span');
      label.className = 'sgs-card-source-label';
      if (!text.startsWith('←')) label.dataset.sourceArrow = '';
      label.textContent = text;
      label.title = title;
      Object.assign(label.style, css);
      return label;
    }));
  }
  return { clear, update, dispose() { clear(); layer?.remove(); } };
}
