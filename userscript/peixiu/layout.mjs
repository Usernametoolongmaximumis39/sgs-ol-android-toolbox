import { isNativeNodeVisibleOnStage } from '@toolbox/src/shared/native-tree.js';

export const width = r => r.right - r.left;
export const height = r => r.bottom - r.top;
const intersects = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const contains = (a, b) => a.left <= b.left && a.right >= b.right && a.top <= b.top && a.bottom >= b.bottom;

export function boundsIn(laya, owner, node, rect) {
  if (!node || node.destroyed || node.visible === false || node.alpha === 0) return null;
  let target = node;
  if (typeof node.render?.localToGlobal === 'function') {
    // Flat controls are drawn at their anchor, including controls without renderWidth.
    if (node.renderVisible === false) return null;
    const w = node.renderWidth ?? node.width * (node.renderScaleX ?? 1);
    const h = node.renderHeight ?? node.height * (node.renderScaleY ?? 1);
    rect = { x: node.renderX - (node.AnchorsX ?? 0) * w, y: node.renderY - (node.AnchorsY ?? 0) * h, width: w, height: h };
    target = node.render;
  }
  if (typeof target.localToGlobal !== 'function' || !isNativeNodeVisibleOnStage(target, laya.stage)) return null;
  const { x, y, width: w, height: h } = rect ?? node.scrollRect ?? { x: 0, y: 0, width: node.width, height: node.height };
  if (!(w > 0 && h > 0)) return null;
  const points = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([px, py]) =>
    owner.globalToLocal(target.localToGlobal(new laya.Point(px, py))));
  const left = Math.min(...points.map(p => p.x)), right = Math.max(...points.map(p => p.x));
  const top = Math.min(...points.map(p => p.y)), bottom = Math.max(...points.map(p => p.y));
  return right > left && bottom > top ? { left, right, top, bottom } : null;
}

export function battleObstacles(bounds, { scene, self }, bar, cards) {
  const seats = new Set([self, ...(scene.seatContainer?.seatUIs ?? scene.seatUIs ?? [])]);
  const boxes = [...seats].map(ui => bounds(ui?.seatAvatar ?? ui?.SeatAvatar));
  for (const controls of [bar, self.spellSelector]) {
    if (!controls || controls.visible === false) continue;
    boxes.push(bounds(controls.txtOptMsg));
    for (const button of controls.btns ?? []) boxes.push(bounds(button));
  }
  boxes.push(bounds(self.countdownTimer));
  for (const { ui } of cards) boxes.push(bounds(ui.bmpFace) ?? bounds(ui));
  return boxes.filter(Boolean);
}

export function placeSuits(ok, table, obstacles) {
  if (!ok || !table) return null;
  const h = height(ok), center = (ok.top + ok.bottom) / 2;
  const gap = Math.max(2, Math.round(h * .08)), right = Math.min(table.right, ok.left) - 2 * gap;
  for (const ratio of [.80, .68, .58]) {
    const size = Math.round(h * ratio), span = 4 * size + 3 * gap;
    const top = Math.round(center - size / 2), bottom = top + size;
    const busy = obstacles.filter(b => b.bottom > top && b.top < bottom && b.left < right);
    for (const end of [right, ...busy.map(b => b.left - gap).sort((a, b) => b - a)]) {
      const box = { left: end - span, right: end, top, bottom };
      if (size > 0 && contains(table, box) && !busy.some(b => intersects(box, b))) return { ...box, size, gap };
    }
  }
  return null;
}

export function mapLayout(bounds, map, stageBox, obstacles) {
  if (!map || !stageBox) return null;
  const cells = (map.boardCellSlots ?? []).map(node => bounds(node)).filter(Boolean);
  const board = cells.length ? {
    left: Math.min(...cells.map(b => b.left)), right: Math.max(...cells.map(b => b.right)),
    top: Math.min(...cells.map(b => b.top)), bottom: Math.max(...cells.map(b => b.bottom)),
  } : bounds(map.boardRoot);
  const viewport = bounds(map, map.getTableViewportRect?.());
  if (!board || !viewport) return null;
  const table = { left: Math.max(viewport.left, stageBox.left), right: Math.min(viewport.right, stageBox.right),
    top: Math.max(viewport.top, stageBox.top), bottom: Math.min(viewport.bottom, stageBox.bottom) };
  const font = Math.max(10, Math.min(26, Math.round(Math.min(width(table) / 70, height(table) / 35))));
  const gap = Math.ceil(font * .55), center = (board.top + board.bottom) / 2;
  const top = Math.max(table.top + gap, Math.min(board.top, center - font * 4.5));
  const bottom = Math.min(table.bottom - gap, Math.max(board.bottom, center + font * 4.5));
  const city = bounds(map.cityNameRoot);
  const blocks = (city ? [...obstacles, city] : obstacles).map(b => ({
    left: b.left - gap, right: b.right + gap, top: b.top - gap, bottom: b.bottom + gap,
  }));
  const left = { left: table.left + gap, right: board.left - gap, top, bottom };
  const right = { left: board.right + gap, right: table.right - gap, top, bottom };
  return { font, center, left: freeAreas(left, blocks), right: freeAreas(right, blocks) };
}

// Keep maximal empty rectangles so a portrait touching the top of a gap
// doesn't discard all the usable space below it.
function freeAreas(side, blocks) {
  let areas = width(side) > 0 && height(side) > 0 ? [side] : [];
  for (const block of blocks) {
    if (!intersects(side, block)) continue;
    const next = areas.flatMap(area => {
      if (!intersects(area, block)) return [area];
      return [{ ...area, right: block.left }, { ...area, left: block.right },
        { ...area, bottom: block.top }, { ...area, top: block.bottom }].filter(r => width(r) > 0 && height(r) > 0);
    });
    areas = next.filter((r, i) => !next.some((other, j) => j !== i && contains(other, r) && (j < i || !contains(r, other))));
  }
  return areas;
}
