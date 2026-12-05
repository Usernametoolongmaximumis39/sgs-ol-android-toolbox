import { labelConnection, reflowLabelPositions } from '@toolbox/src/plugins/shanhetu/label-layout.js';
import { enclosingRect, rectCorners } from '@toolbox/src/plugins/shanhetu/map-rect.js';
import { visibleMapViewport } from '@toolbox/src/plugins/shanhetu/map-viewport.js';
import { isNativeNodeVisibleOnStage } from '@toolbox/src/shared/native-tree.js';

export function mapGeometry(window, layer, scene) {
  const { Point, Render, stage } = window.Laya;
  const canvas = Render?.canvas;
  const client = (canvas?.source ?? canvas)?.getBoundingClientRect?.()
    ?? window.document.getElementById('layaCanvas')?.getBoundingClientRect();
  const screenHeight = stage.canvasRotation ? client?.width : client?.height;
  // Conch may report the canvas in physical pixels. Keep cards proportional
  // on a high-resolution landscape display while preserving small-screen text.
  const unit = stage.height / Math.min(screenHeight || stage.height, 800);
  const clip = visibleMapViewport(window, layer, scene);
  if (!clip || !(unit > 0)) return null;

  function project(sprite, rect) {
    return enclosingRect(rectCorners(rect).map(([x, y]) => {
      const point = sprite.localToGlobal(new Point(x, y), true);
      return { x: point.x / unit, y: point.y / unit };
    }));
  }

  function bounds(sprite) {
    if (!(sprite?.width > 0 && sprite.height > 0) || typeof sprite.localToGlobal !== 'function'
      || !isNativeNodeVisibleOnStage(sprite, stage)) return null;
    const { x, y, w, h } = project(sprite, { x: 0, y: 0, w: sprite.width, h: sprite.height });
    if (![x, y, w, h].every(Number.isFinite)) return null;
    const left = Math.floor(x), top = Math.floor(y);
    return { x: left, y: top, w: Math.ceil(x + w) - left, h: Math.ceil(y + h) - top };
  }

  const handCards = Array.isArray(scene.cardItemList) ? scene.cardItemList : [];
  const controls = [scene.top, scene.baseCommonView?.CoinRoot, scene.generalRoot, scene.skillPanel,
    scene.zhanfaPanel, scene.matePart, scene.playerPoint, scene.traitRefinedBtn, ...handCards].map(bounds).filter(Boolean);
  const buildings = (layer.parent?._children ?? []).filter(part => part === scene.raid || typeof part.onClickCity === 'function')
    .map(bounds).filter(Boolean);
  const { x, y, w, h } = project(layer, clip);
  const left = Math.ceil(x), top = Math.ceil(y);
  const viewport = { x: left, y: top, w: Math.floor(x + w) - left, h: Math.floor(y + h) - top };
  const local = (x, y) => layer.globalToLocal(new Point(x * unit, y * unit), true);
  const origin = local(0, 0), step = local(1, 1);
  const sx = step.x - origin.x, sy = step.y - origin.y;
  if (!(sx > 0 && sy > 0 && viewport.w > 0 && viewport.h > 0)) return null;
  return { unit, viewport, bounds, controls, buildings, local, sx, sy };
}

export function placeNearNodes(geometry, cards, protectBuildings = true) {
  const { viewport, controls, buildings } = geometry;
  return reflowLabelPositions(cards, viewport, controls, buildings, new Map(), protectBuildings ? buildings : []);
}

export function positionOnMap(geometry, sprite, rect) {
  const point = geometry.local(rect.x, rect.y);
  sprite.pos(point.x, point.y);
  sprite.scale(geometry.sx, geometry.sy);
}

export function drawNodeConnector(layer, geometry, anchor, rect) {
  const { end } = labelConnection(anchor, rect);
  const x = Math.max(anchor.x, Math.min(end.x, anchor.x + anchor.w));
  const y = Math.max(anchor.y, Math.min(end.y, anchor.y + anchor.h));
  if (x === end.x && y === end.y) return;
  const from = geometry.local(x, y), to = geometry.local(end.x, end.y);
  layer.graphics.drawLine(from.x, from.y, to.x, to.y, '#b49564', geometry.sx);
}
