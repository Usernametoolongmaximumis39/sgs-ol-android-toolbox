import { nativeSeat, nativeSeatId } from '@toolbox/src/core/seat.js';
import { field, read } from '@toolbox/src/shared/info-runtime.js';
import { DEFAULT_NATIVE_PALETTE, mixNativeColors } from '@toolbox/src/ui/native-theme.js';

const QUANYU = 3793;
const QIANGANG = 3795;
const FIRST_EFFECT_TAG = 37930;
const HISTORY_BUTTON = 37937;
const ALL_EFFECTS = 126;
const ICON_SIZE = 24;
const VECTOR_SIZE = 22;
const TOUCH_MARGIN = 6;
const PRESS_MS = 350;
const BUBBLE_MS = 2400;
const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
const MIN_ICON_SIZE = 14;
const ICON_GAP = 2;
const ROW_NAME = 'sgs-play-assist-quanyu';
const EFFECTS = [
  null,
  { tip: '白虹 · 伤害+1', color: '#ff9384', fill: [6,11,13,4,17,3,16,7,9,14], lines: [[4,10,10,16],[7,13,3.5,16.5]], text: '+1' },
  { tip: '青冥 · 目标+1', color: '#53e1c9', lines: [[8,4,4,4,4,8],[11,4,15,4,15,8],[4,11,4,15,8,15],[9.5,7.5,9.5,11.5],[7.5,9.5,11.5,9.5]], text: '+1' },
  { tip: '辟邪 · 无视防具', color: '#ffcd59', lines: [[15,5,11,3.5,5,6,5,11,6.5,14],[8.5,16.5,11,18.5,15,15.5,17,11.5,17,9],[4,18,18,4]] },
  { tip: '紫电 · 不可响应', color: '#d89aff', fill: [12,3,6,12,10,12,8,19,17,9,12,9,15,3] },
  { tip: '百里 · 额外结算', color: '#77baff', lines: [[18,4,18,8,14,8],[17.5,7.5,14,4.5,10,4,6,5.5,4,8],[4,18,4,14,8,14],[4.5,14.5,8,17.5,12,18,16,16.5,18,14]], text: '2' },
  { tip: '流星 · 无次数限制', color: '#b1e768', lines: [[11,11,8,8,5.5,7.5,3.5,9.5,3.5,12.5,5.5,14.5,8,14,14,8,16.5,7.5,18.5,9.5,18.5,12.5,16.5,14.5,14,14,11,11]] },
];
const validEffect = id => Number.isInteger(id) && id >= 1 && id <= 6;
const effectMask = value => Number.isInteger(value) && value >= 0 && (value & ALL_EFFECTS) === value;
const effectInMask = (id, mask) => validEffect(id) && (mask & (1 << id)) !== 0;
const taggedEffect = node => node.SeatState?.ID - FIRST_EFFECT_TAG + 1;

function recordEffect(history, current, mask) {
  const ordered = history.filter(id => mask & (1 << id));
  for (let id = 1; id <= 6; id++) if ((mask & (1 << id)) && !ordered.includes(id)) ordered.push(id);
  return validEffect(current) ? [current, ...ordered.filter(id => id !== current)] : ordered;
}

function boundsIn(L, node, parent) {
  if (!node?.localToGlobal) return null;
  const rect = node.scrollRect ?? (node.width > 0 && node.height > 0
    ? { x: 0, y: 0, width: node.width, height: node.height } : node.getSelfBounds?.());
  if (!(rect?.width > 0 && rect.height > 0)) return null;
  const corners = [rect.x, rect.x + rect.width].flatMap(x => [rect.y, rect.y + rect.height].map(y =>
    parent.globalToLocal(node.localToGlobal(new L.Point(x, y), true), true)));
  const xs = corners.map(point => point.x), ys = corners.map(point => point.y);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  return [left, right, top, bottom].every(Number.isFinite) && right > left && bottom > top
    ? { left, right, top, bottom } : null;
}

function buttonLayout(L, avatar, parent, anchor, count, markers) {
  const stage = L.stage;
  const portrait = boundsIn(L, avatar, stage) ?? boundsIn(L, parent, stage);
  if (!portrait || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) return null;
  const left = Math.max(0, portrait.left), right = Math.min(stage.width, portrait.right);
  const gap = ICON_GAP, top = Math.max(0, portrait.top + gap), bottom = Math.min(stage.height, portrait.bottom - gap);
  const obstacles = markers.map(node => boundsIn(L, node, stage)).filter(Boolean).map(rect => ({
    ...rect, top: rect.top - TOUCH_MARGIN, bottom: rect.bottom + TOUCH_MARGIN,
  })).filter(rect => rect.left < right + gap && rect.right > left - gap && rect.top < bottom + gap && rect.bottom > top - gap);
  const maxSize = Math.floor(Math.min(Math.max(anchor.height || 0, ICON_SIZE), ICON_SIZE, bottom - top,
    (right - left - (count - 1) * gap) / count));
  for (let size = maxSize; size >= MIN_ICON_SIZE; size--) {
    const width = count * size + (count - 1) * gap;
    const startX = Math.max(left, Math.min(anchor.x, right - width));
    const startY = Math.max(top, Math.min(anchor.y, bottom - size));
    let nearest = null, distance = Infinity;
    const lanes = [startY, ...obstacles.flatMap(rect => [rect.top - size - gap, rect.bottom + gap])];
    for (const y of lanes) {
      if (y < top || y + size > bottom || Math.abs(y - startY) >= distance) continue;
      const inLane = obstacles.filter(rect => y < rect.bottom + gap && y + size > rect.top - gap);
      const starts = [startX, ...inLane.flatMap(rect => [rect.left - width - gap, rect.right + gap])];
      for (const x of starts) {
        if (x < left || x + width > right || inLane.some(rect => x < rect.right + gap && x + width > rect.left - gap)) continue;
        const offset = Math.abs(x - startX) + Math.abs(y - startY);
        if (offset < distance) { distance = offset; nearest = { x, y, size }; }
      }
    }
    if (nearest) return nearest;
  }
  return null;
}

function isChoosingQuanyu(self) {
  const selector = self?.spellSelector;
  if (!selector?.visible || selector.destroyed) return false;
  const matches = skill => {
    const id = Number(skill?.ID ?? skill?.SkillId);
    return id === QUANYU || id === QIANGANG;
  };
  return matches(selector.spell) || selector.btnList?.some(button => matches((button.Data ?? button.data)?.thisObject));
}


function createBubble(window) {
  let active;
  const caller = {};
  function hide(owner) {
    if (!active || owner && active.owner !== owner) return;
    const { sprite, stage, event, timer } = active;
    active = undefined;
    window.clearTimeout(timer);
    stage.off(event, caller, dismiss);
    if (!sprite.destroyed) sprite.destroy(true);
  }
  function dismiss() { hide(); }
  function show(L, scene, owner, icon, effect) {
    hide();
    const { stage } = L, anchor = boundsIn(L, icon, stage);
    if (!anchor || scene.destroyed) return;
    const sprite = new L.Sprite(), label = new L.Text();
    Object.assign(sprite, { name: 'sgs-quanyu-touch-tip', mouseEnabled: false, mouseThrough: true, zOrder: 100000 });
    Object.assign(label, { text: effect.tip, font: 'Microsoft YaHei', fontSize: 16, bold: true,
      color: '#fff6e6', valign: 'middle', mouseEnabled: false, mouseThrough: true });
    const margin = 4, gap = 14, height = 36;
    const width = Math.min(Math.ceil(label.textWidth) + 24, stage.width - margin * 2);
    if (width < 32 || stage.height < height + margin * 2) { label.destroy(); sprite.destroy(); return; }
    const x = clamp((anchor.left + anchor.right - width) / 2, margin, stage.width - width - margin);
    const above = anchor.top - gap - height;
    const y = clamp(above >= margin ? above : anchor.bottom + gap, margin, stage.height - height - margin);
    const point = scene.globalToLocal(new L.Point(x, y));
    sprite.pos(point.x, point.y);
    sprite.scale(1 / Math.abs(scene.globalScaleX || 1), 1 / Math.abs(scene.globalScaleY || 1));
    sprite.size(width, height);
    sprite.graphics.drawRect(0, 0, width, height, DEFAULT_NATIVE_PALETTE.bg, '#514638', 1);
    sprite.graphics.drawRect(1, 1, 3, height - 2, effect.color);
    label.size(width - 16, height);
    label.pos(12, 0);
    sprite.addChild(label);
    scene.addChild(sprite);
    const event = L.Event?.CLICK ?? 'click';
    const timer = window.setTimeout(dismiss, BUBBLE_MS);
    active = { owner, sprite, stage, event, timer };
    stage.on(event, caller, dismiss);
  }
  return { hide, show };
}

function createRow(window, L, scene, parent, seat, dispatcher, bubble) {
  const root = new L.Sprite();
  root.name = ROW_NAME; root.zOrder = 999; root.mouseThrough = true;
  parent.addChild(root);
  const concealed = new Map();
  let button;
  function syncNativeMarkers(markers) {
    for (const [node, saved] of concealed) {
      if (markers.includes(node)) continue;
      if (!node.destroyed) {
        if (node.alpha === 0) node.alpha = saved.alpha;
        if (node.mouseEnabled === false) node.mouseEnabled = saved.mouseEnabled;
      }
      concealed.delete(node);
    }
    for (const node of markers) {
      const saved = concealed.get(node) ?? { alpha: node.alpha, mouseEnabled: node.mouseEnabled };
      if (node.alpha !== 0) saved.alpha = node.alpha;
      if (node.mouseEnabled !== false) saved.mouseEnabled = node.mouseEnabled;
      concealed.set(node, saved);
      node.alpha = 0; node.mouseEnabled = false;
    }
  }
  let hit, holdTimer, held, sceneAllows, nativeAllows;
  let layout = [], size = ICON_SIZE, active = 0, signature = '';
  const events = L.Event ?? {};
  const hideTip = () => {
    if (hit) dispatcher?.event?.('TIPS_OUT_EVENT', { target: hit });
    hit = undefined;
  };
  function cancelHold() {
    if (holdTimer != null) window.clearTimeout(holdTimer);
    holdTimer = undefined;
  }
  function dismiss() {
    cancelHold();
    hideTip();
    bubble.hide(root);
  }
  const interactive = icon => !root.destroyed && root.visible && root.mouseEnabled && icon.visible
    && sceneAllows() && !isChoosingQuanyu(scene.SelfSeatUi);
  const mobile = event => window.conchConfig?.getOS?.() === 'Conch-android' || L.Browser?.onMobile
    || event?.nativeEvent?.touches || event?.nativeEvent?.pointerType === 'touch';
  const icons = EFFECTS.slice(1).map((effect, index) => {
    const icon = new L.Sprite(), text = new L.Text();
    icon.name = 'sgs-quanyu-' + (index + 1);
    icon.ToolTip = effect.tip;
    icon.mouseEnabled = true;
    icon.addChild(text); root.addChild(icon);
    icon.on(events.MOUSE_OVER ?? 'mouseover', root, event => {
      if (!interactive(icon) || mobile(event)) return;
      hideTip(); hit = icon;
      if (!dispatcher?.event) return;
      const tipEvent = Object.assign(L.Pool?.getItem?.('TipsEvent') || {}, {
        target: icon, stageX: L.stage.mouseX, stageY: L.stage.mouseY,
        offsetX: 0, offsetY: 0, pos: 'bottom', space: 7, follow: false,
        width: 0, reverse: false, MouseIn: false, IsNeedCheckBtnMode: true, fromClick: true,
      });
      dispatcher.event('TIPS_OVER_EVENT', tipEvent);
    });
    icon.on(events.MOUSE_DOWN ?? 'mousedown', root, () => {
      cancelHold();
      held = undefined;
      if (!interactive(icon)) return;
      holdTimer = window.setTimeout(() => {
        holdTimer = undefined;
        if (!interactive(icon)) return;
        held = icon;
        hideTip();
        bubble.show(L, scene, root, icon, effect);
      }, PRESS_MS);
    });
    icon.on(events.MOUSE_UP ?? 'mouseup', root, cancelHold);
    icon.on(events.MOUSE_OUT ?? 'mouseout', root, () => { cancelHold(); hideTip(); });
    icon.on(events.CLICK ?? 'click', root, event => {
      cancelHold();
      if (!interactive(icon)) return;
      event?.stopPropagation?.();
      if (held === icon) { held = undefined; return; }
      hideTip();
      if (nativeAllows() && button?.visible && button.parent === parent && !button.destroyed
        && typeof button.SeatState?.ClickCallback === 'function') {
        bubble.hide();
        button.SeatState.ClickCallback();
      } else bubble.show(L, scene, root, icon, effect);
    });
    Object.assign(text, { bold: true, align: 'center', valign: 'middle', mouseEnabled: false, mouseThrough: true });
    return { icon, text };
  });
  function paint(p = DEFAULT_NATIVE_PALETTE) {
    if (!p || root.destroyed) return;
    const unit = size / VECTOR_SIZE;
    const keyline = mixNativeColors('#080c12', p.bg, .04);
    for (let i = 0; i < icons.length; i++) {
      const id = i + 1, effect = EFFECTS[id], { icon, text } = icons[i], index = layout.indexOf(id);
      icon.visible = index >= 0;
      if (!icon.visible) continue;
      icon.size(size, size);
      if (L.Rectangle) icon.hitArea = new L.Rectangle(-1, -TOUCH_MARGIN, size + 2, size + 2 * TOUCH_MARGIN);
      icon.pos(index * (size + ICON_GAP), 0);
      const current = id === active, ink = current ? keyline : effect.color;
      const surface = mixNativeColors(keyline, effect.color, .10);
      icon.graphics.clear();
      // Keep both edges inside the native hit area, even on the narrowest portrait.
      icon.graphics.drawRect(0, 0, size, size, keyline);
      icon.graphics.drawRect(1, 1, size - 2, size - 2, current ? effect.color : surface,
        current ? mixNativeColors(effect.color, '#ffffff', .6) : mixNativeColors(surface, effect.color, .65), 1);
      if (effect.fill) icon.graphics.drawPoly(0, 0, effect.fill.map(n => n * unit), ink);
      for (const line of effect.lines || []) {
        icon.graphics.drawLines(0, 0, line.map(n => n * unit), ink, Math.max(1.3, unit * 1.9));
      }
      text.text = effect.text || '';
      text.color = ink; text.fontSize = Math.round(10 * unit);
      const corner = effect.text === '+1';
      text.size((corner ? 12 : 10) * unit, 10 * unit);
      text.pos((corner ? 8.5 : 6) * unit, (corner ? 10.5 : 6) * unit);
    }
  }
  return {
    parent, seat, anchor: null, mask: 0,
    update({ ordered, current, placement, button: nextButton, effectTags, choosing, allowed, canOperate }) {
      // Native selection can briefly detach and reuse the history button.
      if (!nextButton && choosing && button && !button.parent && !button.destroyed) nextButton = button;
      button = nextButton;
      sceneAllows = allowed; nativeAllows = canOperate;
      syncNativeMarkers(placement ? (button ? [...effectTags, button] : effectTags) : []);
      root.visible = Boolean(placement);
      root.mouseEnabled = Boolean(placement && !choosing);
      if (!root.mouseEnabled) dismiss();
      if (!placement) return;
      const point = parent.globalToLocal(new L.Point(placement.x, placement.y));
      if (root.x !== point.x || root.y !== point.y) dismiss();
      root.pos(point.x, point.y);
      root.scale(1 / Math.abs(parent.globalScaleX || 1), 1 / Math.abs(parent.globalScaleY || 1));
      const next = current + ':' + ordered + ':' + placement.size;
      if (signature !== next) {
        dismiss();
        signature = next; size = placement.size;
        active = current; layout = ordered;
        paint();
      }
    },
    dispose() {
      dismiss(); syncNativeMarkers([]);
      if (!root.destroyed) root.destroy(true);
    },
  };
}

export function createQuanyuDisplay(window) {
  const rows = new Map(), history = new Map(), bubble = createBubble(window);
  function hide() { bubble.hide(); for (const row of rows.values()) row.dispose(); rows.clear(); }
  function clear() { hide(); history.clear(); }
  return { hide, clear,
    observe(packet) {
      if (field(packet, 'IsSpell') || field(packet, 'isSend')) return;
      const data = field(packet, 'Datas'), kind = field(packet, 'DataID'), seatId = field(packet, 'SeatID');
      if (data?.[0] !== QUANYU || !Number.isInteger(seatId) || seatId < 0 || seatId >= 255) return;
      if (kind === 9) history.delete(seatId);
      if (kind === 8 && validEffect(data[2]) && effectMask(data[3])) {
        history.set(seatId, recordEffect(history.get(seatId) || [], data[2], data[3]));
      }
    },
    update(scene, seats, allowed, canOperate) {
      const L = window.Laya;
      if (!L?.Sprite || !L?.Text || !L?.Point) { hide(); return; }
      const choosing = isChoosingQuanyu(scene.SelfSeatUi);
      let markers;
      const displayed = new Set();
      for (const ui of seats) {
        const seat = nativeSeat(ui), seatId = nativeSeatId(ui), parent = ui.stateContainer;
        if (seatId === undefined || ui.destroyed || !parent?.visible || parent.destroyed) continue;
        let row = rows.get(ui);
        if (row && (row.seat !== seat || row.parent !== parent)) {
          row.dispose(); rows.delete(ui); row = null;
        }
        // The classic client can show per-effect text tags instead of the history button.
        // The round side mark (3793) and the separate owner state (37936) stay native.
        const children = (parent._children ?? []).filter(node => node && !node.destroyed);
        const button = children.find(node => node.SeatState?.ID === HISTORY_BUTTON && (node.visible || choosing));
        const effectTags = children.filter(node => node.visible && validEffect(taggedEffect(node)));
        const singleEffect = effectTags.length === 1 ? taggedEffect(effectTags[0]) : undefined;
        const previous = history.get(seatId);
        const knownMask = read(() => seat.GetSkillBuffInfo(QUANYU)[0])
          ?? (choosing && previous ? row?.mask : undefined);
        const tagMask = effectTags.reduce((bits, node) => bits | (1 << taggedEffect(node)), 0);
        const mask = knownMask || tagMask;
        if (!effectMask(mask) || !mask) continue;
        let current = read(() => seat.GetSeatState(QUANYU).Value);
        if (choosing && !effectInMask(current, mask)) current = previous?.[0];
        if (!effectInMask(current, mask)) current = singleEffect ?? previous?.[0] ?? taggedEffect(effectTags[0] ?? {});
        if (!effectInMask(current, mask)) continue;
        const marker = button ?? effectTags.find(node => taggedEffect(node) === current) ?? effectTags[0];
        const anchor = marker ? {
          ...parent.localToGlobal(new L.Point(marker.x, marker.y)),
          height: (marker.height || 0) * Math.abs(parent.globalScaleY || 1),
        } : choosing ? row?.anchor : null;
        if (!anchor) continue;
        const ordered = recordEffect(previous || [], current, mask);
        if (knownMask !== undefined) history.set(seatId, ordered);
        const avatar = ui.seatAvatar ?? ui.SeatAvatar;
        markers ??= seats.flatMap(other => {
          const container = other.stateContainer;
          return container?.visible && !container.destroyed ? container._children || [] : [];
        }).filter(node => node?.visible && !node.destroyed && node.alpha !== 0 && node.name !== ROW_NAME);
        const placement = buttonLayout(L, avatar, parent, anchor, ordered.length,
          markers.filter(node => node !== button && !effectTags.includes(node)));
        if (!placement && !choosing) continue;
        if (!row) {
          row = createRow(window, L, scene, parent, seat, scene.ged || window.GameEventDispatcher?.I?.(), bubble);
          rows.set(ui, row);
        }
        row.anchor = anchor; row.mask = knownMask;
        row.update({ ordered, current, placement, button, effectTags, choosing, allowed, canOperate });
        displayed.add(ui);
      }
      for (const [ui, row] of rows) if (!displayed.has(ui)) { row.dispose(); rows.delete(ui); }
    },
  };
}
