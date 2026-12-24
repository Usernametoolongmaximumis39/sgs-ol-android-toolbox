import { nativeSeatOccupied } from '../../core/seat.js';
import { createSeatReveals } from '../../shared/card-reveals.js';
import { read } from '../../shared/safe-read.js';
import { visibleButtonBox, visibleCardBox, visiblePortraitBox } from '../../shared/native-selection.js';

function selectionAreas(window, seats, self) {
  const areas = seats.filter(nativeSeatOccupied).map(ui => read(() => visiblePortraitBox(window, ui)));
  const bar = read(() => self?.getButtonBar?.()) ?? self?.buttonBar ?? self?.Ai ?? self?.Pt;
  if (bar && !bar.destroyed && bar.visible !== false && bar._visible !== false && Array.isArray(bar.btns)) {
    for (const button of bar.btns) areas.push(read(() => visibleButtonBox(window, bar, button)));
  }
  const hand = self?.cardContainer;
  const rect = hand?.HandCardRect ?? hand?.handCardRect;
  // The common renderer clips the complete hand rectangle. While the game
  // is laying it out, protect only faces whose actual positions are known.
  const complete = rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) && rect.width > 0 && rect.height > 0;
  for (const list of [!complete && hand?.cardUis, hand?.EquipCardUis ?? hand?.equipCardUis]) {
    if (Array.isArray(list)) for (const ui of list) areas.push(read(() => visibleCardBox(window, ui)));
  }
  return areas.filter(Boolean);
}

// Classic tables can place two portraits in the same column. Keep the
// upper player's entire hand scrollable above the next clickable surface.
export function createBattleReveals(ctx, overlay) {
  const { update, ...lifecycle } = createSeatReveals(ctx, overlay);
  const layer = overlay.querySelector('.sgs-card-seat-layer');
  return { ...lifecycle, update(seats, self, readHand, pokerScene) {
    if (pokerScene) return update(seats, self, readHand, pokerScene);
    let areas;
    update(seats, self, (ui, id) => {
      const hand = readHand(ui, id);
      // Read geometry in the renderer's measurement phase. Forcing a layout
      // at its uncapped height would scroll the last row out of view each tick.
      if (hand?.count) areas ??= selectionAreas(ctx.window, seats, self);
      return hand;
    });
    if (!areas?.length) return;
    for (const box of layer.children) {
      const { style } = box;
      const left = parseFloat(style.left), right = left + parseFloat(style.width);
      const top = parseFloat(style.top), max = parseFloat(style.maxHeight);
      let height = max;
      for (const area of areas) {
        if (area.right <= left || area.left >= right || area.bottom <= top + .01) continue;
        height = Math.min(height, Math.max(0, area.top - top - 1));
      }
      if (height < max) style.maxHeight = height + 'px';
    }
  } };
}
