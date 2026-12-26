import { panelFits, panelViewport, reportPanelOverflow } from '../../../shared/panel-viewport.js';
import { canvasTurn, nativeBox } from '../../../shared/card-reveals.js';
import { cardBox, cardSuit, isSelectable, isSelected } from './native.js';
import { orderRoutes, playable } from './plays.js';
import { DIRECTIONS } from './routes.js';

const POSITION_GAP = 8;
const BUTTON_GAP = 4;
const SUITS = [3, 1, 4, 2].map(id => DIRECTIONS[id - 1]);

const styles = `
  /* Above .sgs-cards-overlay (2147482900) and below the toolbox shell (2147483000). */
  :host{position:fixed;inset:0;z-index:2147482950;pointer-events:none;
    color:var(--sgs-text,#eee3cc);font-family:var(--sgs-font,"Microsoft YaHei",sans-serif)}
  [hidden]{display:none!important}
  .routes,.suits,.lock{position:absolute;box-sizing:border-box}
  .routes{color:var(--sgs-text,#eee3cc);
    width:max-content;
    border-radius:6px;padding:3px 5px;font-size:calc(14px + var(--sgs-font-offset,0px));line-height:1.35;
    background:linear-gradient(var(--sgs-surface,#252721),
      color-mix(in srgb,var(--sgs-bg,#191a16) 28%,var(--sgs-surface,#252721)))}
  .routes ol{display:flex;flex-direction:column;align-items:stretch;gap:3px;margin:0;padding:0;list-style:none}
  .routes li{display:flex;box-sizing:border-box;flex-wrap:nowrap;align-items:center;gap:5px;max-width:100%;
    padding:3px 5px;border-radius:6px;white-space:nowrap}
  .route-no,.route-status{flex:none;display:inline-grid;place-items:center;white-space:nowrap;
    border-radius:4px;font-variant-numeric:tabular-nums;font-weight:600}
  .route-no{min-width:calc(15px + var(--sgs-font-offset,0px));padding:1px 3px;
    background:color-mix(in srgb,var(--sgs-border,#685535) 22%,var(--sgs-surface,#252721));
    font-size:calc(11px + var(--sgs-font-offset,0px))}
  .red{color:var(--sgs-danger,#f58980)}
  .route-head{flex:none;display:inline-flex;align-items:center;gap:4px;margin-top:0}
  .route-status{padding:1px 4px;border:1px solid color-mix(in srgb,var(--sgs-border,#685535) 65%,transparent);
    background:color-mix(in srgb,var(--sgs-border,#685535) 15%,var(--sgs-surface,#252721));
    font-size:calc(11px + var(--sgs-font-offset,0px))}
  .route-steps{display:flex;flex-wrap:nowrap;align-items:center;gap:2px;flex:none;white-space:nowrap}
  .route-step{display:inline-flex;align-items:center;gap:2px;flex:none}
  .step-sep{color:color-mix(in srgb,var(--sgs-text,#eee3cc) 62%,var(--sgs-surface,#252721));
    font-size:calc(13px + var(--sgs-font-offset,0px));line-height:1}
  .slot{display:inline-flex;align-items:baseline;gap:1px;padding:1px 5px;border-radius:5px;white-space:nowrap;pointer-events:auto;
    border:1px solid color-mix(in srgb,var(--sgs-border,#685535) 55%,transparent);
    color:var(--sgs-text,#eee3cc);background:color-mix(in srgb,var(--sgs-bg,#191a16) 42%,var(--sgs-surface,#252721))}
  .route-head,.slot{box-sizing:border-box;min-height:calc(25px + 1.35 * var(--sgs-font-offset,0px))}
  .slot.red{color:var(--sgs-danger,#f58980)}
  .slot-suit{font-family:"Segoe UI Symbol","Microsoft YaHei",sans-serif;font-variant-emoji:text;
    font-size:calc(15px + var(--sgs-font-offset,0px));line-height:1}
  .slot-rank{font-size:calc(12px + var(--sgs-font-offset,0px));font-variant-numeric:tabular-nums;font-weight:600}
  .slot-name{color:var(--sgs-text,#eee3cc)}
  .slot[data-first-step]{border-color:color-mix(in srgb,var(--sgs-accent,#d7b66d) 68%,transparent);
    background:color-mix(in srgb,var(--sgs-accent,#d7b66d) 12%,var(--sgs-surface,#252721))}
  .slot[data-first-step] .slot-name{font-weight:700}
  .slot.missing{border-style:dashed;background:transparent}
  .slot-miss{color:color-mix(in srgb,var(--sgs-text,#eee3cc) 78%,var(--sgs-surface,#252721))}
  .routes li[data-playable]{box-shadow:inset 3px 0 0 var(--sgs-accent,#d7b66d);
    background:linear-gradient(90deg,color-mix(in srgb,var(--sgs-accent,#d7b66d) 13%,var(--sgs-surface,#252721)),
      var(--sgs-surface,#252721))}
  li[data-playable] .route-no{background:var(--sgs-accent,#d7b66d);color:var(--sgs-surface,#252721)}
  li[data-playable] .route-status{border-color:color-mix(in srgb,var(--sgs-accent,#d7b66d) 68%,transparent);
    background:color-mix(in srgb,var(--sgs-accent,#d7b66d) 15%,var(--sgs-surface,#252721))}
  ol[data-has-playable] li:not([data-playable]){opacity:.72}
  ol[data-has-hit] li:not([data-hit]){opacity:.56}
  ol[data-has-hit] li[data-hit]{opacity:1;box-shadow:inset 4px 0 0 var(--sgs-accent,#d7b66d);
    background:linear-gradient(90deg,color-mix(in srgb,var(--sgs-accent,#d7b66d) 20%,var(--sgs-surface,#252721)),
      var(--sgs-surface,#252721))}
  .slot[data-hit]{animation:peixiu-hit-pulse 1.05s ease-in-out infinite}
  @keyframes peixiu-hit-pulse{
    0%,100%{border-color:var(--sgs-accent,#d7b66d);
      background:color-mix(in srgb,var(--sgs-accent,#d7b66d) 28%,var(--sgs-surface,#252721));
      box-shadow:0 0 0 1px color-mix(in srgb,var(--sgs-accent,#d7b66d) 82%,transparent),
        0 0 10px color-mix(in srgb,var(--sgs-accent,#d7b66d) 36%,transparent)}
    50%{border-color:color-mix(in srgb,var(--sgs-accent,#d7b66d) 55%,var(--sgs-text,#eee3cc));
      background:color-mix(in srgb,var(--sgs-accent,#d7b66d) 44%,var(--sgs-surface,#252721));
      box-shadow:0 0 0 2px color-mix(in srgb,var(--sgs-accent,#d7b66d) 95%,transparent),
        0 0 16px color-mix(in srgb,var(--sgs-accent,#d7b66d) 60%,transparent)}
  }
  @media (prefers-reduced-motion:reduce){
    .slot[data-hit]{animation:none;border-color:var(--sgs-accent,#d7b66d);
      background:color-mix(in srgb,var(--sgs-accent,#d7b66d) 34%,var(--sgs-surface,#252721));
      box-shadow:0 0 0 2px color-mix(in srgb,var(--sgs-accent,#d7b66d) 85%,transparent)}
  }
  .suits{display:flex;gap:var(--suit-gap,${BUTTON_GAP}px);pointer-events:none}
  .suits[data-vertical]{flex-direction:column}
  .suits button{flex:none;width:var(--suit-size);height:var(--suit-size);display:grid;place-items:center;
    padding:0;border:1px solid var(--sgs-border,#685535);border-radius:6px;
    pointer-events:auto;cursor:pointer;touch-action:manipulation;user-select:none;-webkit-touch-callout:none;
    background:var(--sgs-surface,#252721);color:var(--sgs-text,#eee3cc);
    font:600 min(22px,calc(var(--suit-size) * .64)) / 1 "Segoe UI Symbol","Microsoft YaHei",sans-serif;
    box-shadow:0 2px 5px rgba(0,0,0,.32)}
  .suits button.red{color:var(--sgs-danger,#f58980)}
  .suits button:hover,.suits button:focus-visible{border-color:var(--sgs-accent,#d7b66d)}
  .suits button:focus-visible{outline:2px solid var(--sgs-accent,#d7b66d);outline-offset:2px}
  .suits button[aria-pressed=true],.suits button[aria-pressed=mixed]{background:var(--sgs-selected,#4b422d)}
  .suits button[aria-pressed=true]{border-color:var(--sgs-accent,#d7b66d);
    box-shadow:inset 0 -2px var(--sgs-accent,#d7b66d),0 2px 5px rgba(0,0,0,.32)}
  .suits button[aria-pressed=mixed]{border-style:dashed;border-color:var(--sgs-accent,#d7b66d)}
  .suits button:disabled{opacity:.48;cursor:default}
  .lock{display:grid;place-items:center;width:16px;height:16px;border-radius:4px;
    background:var(--sgs-surface,#252721);color:var(--sgs-accent,#d7b66d);
    border:1px solid currentColor;font-size:10px;line-height:1}
`;

const width = box => box.right - box.left;
const height = box => box.bottom - box.top;
const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

export function mapBoxes(window, map) {
  // Measure the occupied cells. The native grid root includes empty rows and columns.
  const cells = (map.boardCellSlots || []).map(node => nativeBox(window, node)).filter(Boolean);
  const board = cells.length ? {
    left: Math.min(...cells.map(box => box.left)), right: Math.max(...cells.map(box => box.right)),
    top: Math.min(...cells.map(box => box.top)), bottom: Math.max(...cells.map(box => box.bottom)),
  } : nativeBox(window, map.boardRoot) ?? nativeBox(window, map.panel);
  const table = nativeBox(window, map, 0, 0, map.getTableViewportWidth?.() ?? map.width, map.height);
  if (!board || !table) return null;
  return { board, table, city: nativeBox(window, map.cityNameRoot), map };
}

function rotateBox(box, turn) {
  if (turn === 90) return { left: -box.bottom, right: -box.top, top: box.left, bottom: box.right };
  if (turn === 270) return { left: box.top, right: box.bottom, top: -box.right, bottom: -box.left };
  if (turn === 180) return { left: -box.right, right: -box.left, top: -box.bottom, bottom: -box.top };
  return box;
}

export function placeSuits({ table, confirm, turn = 0, controls = [] }, viewport, obstacles) {
  const orient = box => rotateBox(box, (360 - turn) % 360);
  const area = orient(table), ok = orient(confirm);
  const size = Math.round(Math.max(26, Math.min(39, width(area) / 16)));
  const right = Math.floor(ok.left - POSITION_GAP);
  const top = Math.round((ok.top + ok.bottom - size) / 2);
  const occupied = [...obstacles, ...controls].map(orient).filter(box => box.top < top + size && box.bottom > top);
  const span = size * SUITS.length + BUTTON_GAP * (SUITS.length - 1);
  const edges = [right, ...occupied.map(box => Math.floor(box.left - BUTTON_GAP)).filter(edge => edge < right)]
    .sort((a, b) => b - a);
  for (const edge of edges) {
    const slot = { left: edge - span, right: edge, top, bottom: top + size };
    if (!panelFits(slot, area) || occupied.some(box => overlaps(slot, box))) continue;
    const box = rotateBox(slot, turn);
    if (!panelFits(box, viewport)) return null;
    return { left: box.left, top: box.top, size, gap: BUTTON_GAP, vertical: turn % 180 !== 0 };
  }
  return null;
}

const lower = (box, dy) => box && ({ ...box, top: box.top + dy, bottom: box.bottom + dy });

function placeRoutes(routes, board, table, viewport, obstacles, city, movable) {
  const panelWidth = routes.offsetWidth;
  const panelHeight = routes.offsetHeight;
  const left = Math.round((board.left + board.right - panelWidth) / 2);
  const bottom = Math.floor(board.top - POSITION_GAP);
  const box = { left, right: left + panelWidth, top: bottom - panelHeight, bottom };
  // Keep the same board-relative anchor, including when the canvas is letterboxed.
  const area = { left: Math.max(table.left, viewport.left), right: Math.min(table.right, viewport.right),
    top: viewport.top, bottom: Math.min(table.bottom, viewport.bottom) };
  if (city && overlaps(box, city)) return null;
  if (panelFits(box, area) && !obstacles.some(other => overlaps(box, other))) return { ...box, dy: 0 };
  if (!movable || left < area.left || box.right > area.right) return null;
  // Try the first free strip below the portraits. The seal follows the board.
  let top = Math.max(box.top, Math.ceil(area.top));
  for (const other of [...obstacles].sort((a, b) => a.top - b.top)) {
    if (overlaps({ ...box, top, bottom: top + panelHeight }, other)) top = Math.ceil(other.bottom + BUTTON_GAP);
  }
  const dy = top - box.top;
  const moved = lower(board, dy), seal = lower(city, dy);
  if (dy <= 0 || moved.bottom + POSITION_GAP > area.bottom || (seal && seal.bottom > area.bottom)) return null;
  const swept = { ...board, bottom: moved.bottom + POSITION_GAP };
  if (obstacles.some(other => overlaps(swept, other) || (seal && overlaps(seal, other)))) return null;
  return { ...lower(box, dy), dy };
}

function setPixel(node, name, value) {
  const rounded = `${Math.round(value)}px`;
  if (node.style[name] !== rounded) node.style[name] = rounded;
}

function position(node, left, top) {
  setPixel(node, 'left', left);
  setPixel(node, 'top', top);
}

export function createOverlay(ctx, onSuit) {
  const { document, window, scope } = ctx;
  const reportRoutes = reportPanelOverflow(ctx), reportSuits = reportPanelOverflow(ctx);
  const make = (tag, className, content) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content) node.textContent = content;
    return node;
  };
  const host = make('div');
  host.dataset.sgsPeixiu = '';
  const shadow = host.attachShadow({ mode: 'open' });
  const routes = make('section', 'routes'), suits = make('div', 'suits'), locks = make('div');
  routes.hidden = suits.hidden = true;
  routes.setAttribute('aria-label', '地图走法');
  suits.setAttribute('role', 'group');
  suits.setAttribute('aria-label', '采风花色快捷选牌');
  locks.setAttribute('aria-hidden', 'true');
  const buttons = new Map();
  for (const suit of SUITS) {
    const button = make('button', suit.suit <= 2 ? 'red' : '', suit.symbol);
    const label = `单击选中或取消${suit.name}，可叠加其他花色。右键、长按或 Shift+Enter 选其余花色。`;
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', 'false');
    button.dataset.suit = String(suit.suit);
    scope.listen(button, 'click', event => onSuit(suit.suit, false, event));
    scope.listen(button, 'keydown', event => {
      if (!event.shiftKey || event.key !== 'Enter' || event.repeat) return;
      event.preventDefault();
      onSuit(suit.suit, true, event);
    });
    buttons.set(button, suit.suit);
    suits.append(button);
  }
  shadow.append(make('style', '', styles), routes, suits, locks);
  (document.body || document.documentElement).append(host);
  scope.add(ctx.ui.mountStyles(shadow));
  scope.add(() => host.remove());
  scope.add(ctx.ui.nativeTheme.watch(palette => {
    for (const key of ['bg', 'surface', 'text', 'border', 'accent', 'danger', 'selected']) {
      const color = palette[key];
      if (color) host.style.setProperty(`--sgs-${key}`, color);
    }
  }, { target: host }));
  const badges = new Map();
  let routeKey = '';
  let layoutKey = '';
  let shift = null;
  function restoreMap() {
    if (!shift) return;
    for (const layer of shift.layers) {
      if (!layer.destroyed && layer.y === shift.target) layer.y = shift.origin;
    }
    shift = null;
    layoutKey = '';
  }
  scope.add(restoreMap);
  let list, detailedRows = [];
  let suitAnchorKey = '', lockedSuitFit = null;

  function updateRoutes(boxes, plan, count, battleBoxes, routePicks, activeFocus = null) {
    if (!boxes?.board || !count || plan?.covered !== count || !routePicks?.length) {
      restoreMap();
      routes.hidden = true; layoutKey = ''; reportRoutes(false); return;
    }
    const { picks } = orderRoutes(plan.paths, routePicks);
    const canWalk = picks.map(playable);
    const key = JSON.stringify(picks.map(route => route.map(({ id, label, aria, missing }) => [id, label, aria, missing])));
    if (!routes.firstChild || key !== routeKey) {
      routeKey = key;
      routes.replaceChildren();
      list = make('ol');
      detailedRows = [];
      list.setAttribute('role', 'list');
      list.toggleAttribute('data-has-playable', canWalk.some(Boolean));
      picks.forEach((route, index) => {
        const row = make('li');
        const number = String(index + 1);
        const badge = make('span', 'route-no', number);
        badge.setAttribute('aria-hidden', 'true');
        const missing = route.filter(pick => pick.missing).length;
        const status = canWalk[index] ? '可走' : `缺${missing}`;
        row.toggleAttribute('data-playable', canWalk[index]);
        row.setAttribute('aria-label', `路线${number}（${status}）：${route.map(pick => pick.aria).join('、')}`);
        const head = make('span', 'route-head');
        head.append(badge, make('span', 'route-status', status));
        const steps = make('span', 'route-steps');
        route.forEach((pick, step) => {
          const group = make('span', 'route-step');
          if (step) {
            const separator = make('span', 'step-sep', '›');
            separator.setAttribute('aria-hidden', 'true');
            group.append(separator);
          }
          const slot = make('span', 'slot');
          if (step === 0) detailedRows.push({ row, firstSlot: slot, firstPick: pick });
          slot.classList.toggle('red', pick.suit <= 2);
          slot.classList.toggle('missing', pick.missing);
          slot.toggleAttribute('data-first-step', step === 0 && !pick.missing);
          slot.title = pick.aria;
          slot.append(make('span', 'slot-suit', pick.symbol));
          if (pick.rank) slot.append(make('span', 'slot-rank', pick.rank));
          if (pick.missing) slot.append(make('span', 'slot-miss', '缺'));
          else if (pick.shortName || pick.name) slot.append(make('span', 'slot-name', pick.shortName || pick.name));
          group.append(slot);
          steps.append(group);
        });
        row.append(head, steps);
        list.append(row);
      });
      routes.append(list);
    }
    let anyHit = false;
    for (const { row, firstSlot, firstPick } of detailedRows) {
      const isHit = Boolean(!firstPick.missing && activeFocus
        && (activeFocus.ids.has(firstPick.id) || activeFocus.suits.has(firstPick.suit)));
      row.toggleAttribute('data-hit', isHit);
      firstSlot.toggleAttribute('data-hit', isHit);
      anyHit ||= isHit;
    }
    list.toggleAttribute('data-has-hit', anyHit);
    const { map, table } = boxes;
    const layers = [map?.boardLayer, map?.selfLayer, map?.boardEffectLayer];
    const scale = map && !canvasTurn(window) ? height(table) / map.height : 0;
    // Native layout can reset the roots between frames. Never add a second offset.
    if (shift && (map !== shift.map || layers.some((layer, i) => layer !== shift.layers[i]
      || layer.destroyed || layer.y !== shift.target))) restoreMap();
    const applied = shift ? (shift.target - shift.origin) * scale : 0;
    const board = lower(boxes.board, -applied), city = lower(boxes.city, -applied);
    const movable = Number.isFinite(scale) && scale > 0 && layers.every(layer => layer && !layer.destroyed
      && layer.parent === map && Number.isFinite(layer.y) && layer.y === layers[0].y);
    const obstacles = [...battleBoxes, suits.hidden ? null : suits.getBoundingClientRect()].filter(Boolean);
    const core = document.querySelector('[data-sgs-toolbox="core"]');
    const offset = core?.style.getPropertyValue('--sgs-font-offset') || '0px';
    const viewport = panelViewport(window);
    const geometry = [viewport, board, table, city, ...obstacles].filter(Boolean)
      .flatMap(({ left, top, right, bottom }) => [left, top, right, bottom].map(value => Math.round(value * 1024)));
    const layout = [key, offset, movable, scale, ...geometry].join('|');
    if (layout === layoutKey) return;
    restoreMap();
    layoutKey = layout;
    if (host.style.getPropertyValue('--sgs-font-offset') !== offset) host.style.setProperty('--sgs-font-offset', offset);
    routes.hidden = false;
    const fit = placeRoutes(routes, board, table, viewport, obstacles, city, movable);
    if (fit?.dy) {
      const origin = layers[0].y, target = origin + fit.dy / scale;
      shift = { map, layers, origin, target };
      for (const layer of layers) layer.y = target;
    }
    if (fit) position(routes, fit.left, fit.top);
    else routes.hidden = true;
    reportRoutes(!fit);
  }

  function updateSuits(geometry, cards, locked, map, obstacles = []) {
    if (!geometry) { suits.hidden = true; reportSuits(false); return; }
    const anchor = [geometry.turn, geometry.scaleKey, ...Object.values(geometry.table)].join('|');
    if (anchor !== suitAnchorKey || !lockedSuitFit) {
      suitAnchorKey = anchor;
      lockedSuitFit = placeSuits(geometry, geometry.table, [map?.board, ...obstacles].filter(Boolean));
    }
    const fit = lockedSuitFit;
    const span = fit && fit.size * SUITS.length + fit.gap * (SUITS.length - 1);
    const visible = Boolean(fit && panelFits({ left: fit.left, top: fit.top,
      right: fit.left + (fit.vertical ? fit.size : span), bottom: fit.top + (fit.vertical ? span : fit.size) }, panelViewport(window)));
    suits.hidden = !visible;
    reportSuits(!visible);
    if (!visible) return;
    const { left, top, size, gap, vertical } = fit;
    suits.toggleAttribute('data-vertical', vertical);
    position(suits, left, top);
    if (suits.style.getPropertyValue('--suit-gap') !== `${gap}px`) suits.style.setProperty('--suit-gap', `${gap}px`);
    if (suits.style.getPropertyValue('--suit-size') !== `${size}px`) suits.style.setProperty('--suit-size', `${size}px`);
    const eligible = cards.filter(entry => !locked.has(entry.id) && isSelectable(entry.ui, geometry.hand));
    for (const [control, suit] of buttons) {
      const matching = eligible.filter(({ ui }) => cardSuit(ui) === suit);
      const selected = matching.filter(({ ui }) => isSelected(ui)).length;
      const state = selected === 0 ? 'false' : selected === matching.length ? 'true' : 'mixed';
      if (control.getAttribute('aria-pressed') !== state) control.setAttribute('aria-pressed', state);
      control.disabled = !eligible.length;
    }
  }

  function updateLocks(cards, locked) {
    const drawn = new Set();
    for (const { id, ui, inHand } of cards) {
      if (!locked.has(id)) continue;
      const box = cardBox(window, ui);
      if (!box || width(box) < 12 || height(box) < 12) continue;
      let badge = badges.get(id);
      if (!badge) {
        badge = make('span', 'lock', '锁');
        locks.append(badge);
        badges.set(id, badge);
      }
      drawn.add(id);
      if (inHand) position(badge, box.left + 3, box.bottom - 18);
      else position(badge, box.right - 19, box.top + Math.max(0, (height(box) - 16) / 2));
    }
    for (const [id, badge] of badges) if (!drawn.has(id)) { badge.remove(); badges.delete(id); }
  }

  const canPick = control => !suits.hidden && buttons.has(control) && !control.disabled;
  return { updateRoutes, updateSuits, updateLocks, canPick, suitHit(event) {
    const control = event.composedPath().find(node => buttons.has(node));
    return canPick(control) ? { control, suit: buttons.get(control) } : null;
  } };
}
