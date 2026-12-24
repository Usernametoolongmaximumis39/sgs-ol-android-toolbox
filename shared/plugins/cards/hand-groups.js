import { ResourceScope } from '../../core/resources.js';
import { groupedHandLayout, HAND_GROUP_NAMES } from './hand-order.js';

const owners = new WeakMap();
export function setHandGroupingMode(container, mode) { owners.get(container)?.setMode(mode); }

export function createHandGrouping(ctx) {
  const theme = ctx.ui.nativeTheme;
  let container = null, resources = null, root = null, mode = null, labels = [], lastLayout = null;
  function hide() { if (root) root.visible = false; lastLayout = null; }
  function draw() {
    if (!root || !lastLayout) return;
    const { layout, start, y, cardWidth } = lastLayout;
    root.visible = mode === 'type' && layout.overlapping &&
      [start, y, cardWidth, layout.width, start + layout.width].every(Number.isFinite) &&
      layout.positions.every(Number.isFinite);
    root.graphics.clear();
    let used = 0;
    const laneEnds = [];
    const MAX_LANES = 32;
    const controls = root.visible ? container.getChildByName?.('sgs-toolbox-hand-sort') : null;
    let controlBounds;
    if (controls?.visible) {
      const { x, y, width, height } = controls;
      const right = x + width, top = y - 2, bottom = y + height + 2;
      if ([x, y, width, height, right, top, bottom].every(Number.isFinite) && width >= 0 && height >= 0) {
        controlBounds = { left: x, right, top, bottom };
      }
    }
    if (root.visible) for (let i = 0; i < layout.keys.length; i++) {
      if (i && layout.keys[i] === layout.keys[i - 1]) continue;
      let end = i + 1;
      while (end < layout.keys.length && layout.keys[end] === layout.keys[i]) end++;
      const left = start + layout.positions[i];
      const right = start + (end < layout.keys.length ? layout.positions[end] : layout.positions.at(-1) + cardWidth);
      const title = HAND_GROUP_NAMES[layout.keys[i]], width = title.length * 11 + 8;
      const x = Math.max(start, Math.min(left + 2, start + layout.width - width));
      const labelRight = x + width;
      const dividerWidth = Math.max(1, right - left - 3);
      if (![left, right, x, labelRight, dividerWidth].every(Number.isFinite)) continue;
      let lane = 0;
      // Keep complete group names readable near the draggable sort bar.
      // Selection must not lift the group row into the game's action buttons.
      for (; lane < MAX_LANES; lane++) {
        const top = y - 19 - lane * 17;
        const touchesControls = controlBounds && x < controlBounds.right && labelRight > controlBounds.left &&
          top < controlBounds.bottom && top + 16 > controlBounds.top;
        if ((laneEnds[lane] ?? -Infinity) + 3 <= x && !touchesControls) break;
      }
      if (lane === MAX_LANES) continue;
      laneEnds[lane] = labelRight;
      let label = labels[used++];
      if (!label) {
        label = new (ctx.window.Laya ?? ctx.window.laya).Text();
        label.font = 'Microsoft YaHei'; label.fontSize = 11; label.mouseEnabled = false;
        label.height = 16; label.align = 'center'; label.valign = 'middle';
        root.addChild(label); labels.push(label);
      }
      label.visible = true; label.text = title; label.width = width;
      label.color = theme.palette.accent; label.bgColor = theme.palette.bg;
      label.pos(x, y - 19 - lane * 17);
      root.graphics.drawRect(left + 1, y - 2, dividerWidth, 1, theme.palette.border);
    }
    for (let i = used; i < labels.length; i++) labels[i].visible = false;
  }
  function apply() {
    if (ctx.settings.get('handGroupSpacing', true) === false || !mode || !container || container.destroyed || container.dragIng || container.switchIng) { hide(); return; }
    const cards = container.cardUis, rect = container.HandCardRect ?? container.handCardRect;
    const cardWidth = Number((container.CardUiSize ?? container.cardUiSize)?.width);
    const y = container.NORMAL_Y;
    // Virtual cards use a separate native stack. Keep that interaction intact.
    if (!cards?.length || container.virtualCardUis?.length || container.virtualGeneralUis?.length ||
        !rect || ![rect.x, rect.width, y, cardWidth].every(Number.isFinite) ||
        !(cardWidth > 0) || !cards.every(ui => Number.isFinite(ui.EndX))) { hide(); return; }
    const start = cards[0].EndX;
    let right = rect.x + rect.width;
    const additional = container.additionalCardUis;
    if (additional?.length && Number.isFinite(additional[0].EndX)) right = Math.min(right, additional[0].EndX);
    const availableWidth = right - start;
    if (!Number.isFinite(availableWidth)) { hide(); return; }
    const layout = groupedHandLayout(cards, mode, availableWidth, cardWidth, container.MAX_HGAP ?? 2);
    if (!layout || !Number.isFinite(layout.width) || layout.width > availableWidth + 0.5 ||
        !layout.positions.every(position => Number.isFinite(position) && Number.isFinite(start + position))) { hide(); return; }
    cards.forEach((ui, i) => { ui.EndX = start + layout.positions[i]; });
    lastLayout = { layout, start, cardWidth, y };
    draw();
  }
  function detach() {
    const previous = container;
    if (previous) owners.delete(previous);
    resources?.dispose(); resources = null;
    root?.destroy?.(true); root = null; labels = []; container = null; mode = null; lastLayout = null;
    if (previous && !previous.destroyed) previous.invalidateLayoutHandCard?.();
  }
  const controller = {
    setMode(value) { mode = value; container?.invalidateLayoutHandCard?.(); },
    update(next) {
      if (next === container) { draw(); return; }
      detach();
      if (!next || typeof next.layoutHandCard !== 'function' || typeof next.addChild !== 'function') return;
      const laya = ctx.window.Laya ?? ctx.window.laya;
      if (!laya?.Sprite || !laya?.Text || owners.has(next)) return;
      container = next; resources = new ResourceScope();
      root = new laya.Sprite(); root.name = 'sgs-hand-groups'; root.mouseEnabled = false; root.visible = false;
      container.addChild(root); owners.set(container, controller);
      resources.patch(container, 'layoutHandCard', original => function (...args) {
        const result = original.apply(this, args); apply(); return result;
      });
      resources.add(theme.watch(draw, { target: root }));
    },
    detach, dispose: detach,
  };
  ctx.scope.add(detach);
  return controller;
}
