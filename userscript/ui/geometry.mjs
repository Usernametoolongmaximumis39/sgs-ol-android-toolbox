// Pure layout maths for the landscape phone shell. All values are CSS pixels.
export const ORB_SIZE = 52;
export const EDGE_GAP = 4;
export const SHEET_MIN = 340;
export const SHEET_MAX = 460;

const SIDES = ['top', 'right', 'bottom', 'left'];

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// Native and CSS insets describe the same cutout, so take the larger, not the sum.
export function mergeInsets(...sources) {
  return Object.fromEntries(SIDES.map(side =>
    [side, Math.max(0, ...sources.map(insets => Math.round(Number(insets?.[side]) || 0)))]));
}

export function orbBounds({ vw, vh, safe }) {
  const minX = safe.left;
  const minY = safe.top + EDGE_GAP;
  return {
    minX, maxX: Math.max(minX, vw - safe.right - ORB_SIZE),
    minY, maxY: Math.max(minY, vh - safe.bottom - EDGE_GAP - ORB_SIZE),
  };
}

export function orbPoint(bounds, side, yRatio) {
  return {
    x: side === 'left' ? bounds.minX : bounds.maxX,
    y: Math.round(bounds.minY + clamp(yRatio, 0, 1) * (bounds.maxY - bounds.minY)),
  };
}

export function snapOrb({ x, y }, vw, { minY, maxY }) {
  return {
    side: x + ORB_SIZE / 2 < vw / 2 ? 'left' : 'right',
    yRatio: maxY > minY ? clamp((y - minY) / (maxY - minY), 0, 1) : 0.24,
  };
}

// The quick dock is centred on the handle, then kept inside the safe area.
export function dockTop({ orbY, dockHeight, vh, safe }) {
  const min = safe.top + EDGE_GAP;
  const max = Math.max(min, vh - safe.bottom - EDGE_GAP - dockHeight);
  return Math.round(clamp(orbY + ORB_SIZE / 2 - dockHeight / 2, min, max));
}

// The rail background runs under a cutout on the docked side; its buttons do not.
export function sheetWidth({ vw, safe, side }) {
  const far = side === 'left' ? safe.right : safe.left;
  return Math.max(0, Math.min(vw - far, Math.round(clamp(vw * 0.5, SHEET_MIN, SHEET_MAX)) + safe[side]));
}

// WebView may already have shrunk its visual viewport for the keyboard.
export function keyboardInset({ overlap, layoutHeight, visualBottom, vh }) {
  const alreadyRemoved = Math.max(0, layoutHeight - visualBottom);
  return Math.round(clamp((Number(overlap) || 0) - alreadyRemoved, 0, Math.max(0, vh - 96)));
}

// Integer rectangle for the native touch filter, limited to the viewport.
export function hitRect({ left, top, right, bottom }, width, height) {
  return [clamp(Math.floor(left), 0, width), clamp(Math.floor(top), 0, height),
    clamp(Math.ceil(right), 0, width), clamp(Math.ceil(bottom), 0, height)];
}
