import { labelLines } from '@toolbox/src/plugins/shanhetu/presentation.js';
import { labelDistance } from '@toolbox/src/plugins/shanhetu/label-layout.js';
import { drawNodeConnector, mapGeometry, placeNearNodes, positionOnMap } from './layout.mjs';

const hold = 2200;
const speed = 19;
// Both remastered clients register FZLBGBK.ttf under this Laya font name.
export const NODE_FONT = 'fzlbgbk';
const DETAIL_FONT = 'sans-serif';
const PAD = 8;
const HEADING = 27;
const TEXT_BOTTOM = 2;
const MIN_WIDTH = 144;
const CARD_SIZES = [[208, 184], [244, 190], [184, 184], [170, 190], [216, 125], [176, 108], [156, 132]];

function textLines(node) {
  const options = node.options.map(option => ({ ...option, loss: null, gainDetail: null }));
  const rows = labelLines({ ...node, options }).map(({ text, kind }) => {
    if (kind === 'stats') text = text.replace(/ {2,}/g, ' ');
    if (kind === 'reward') text = text.replace(/铜钱 (?=\d)/g, '铜钱').replace(/ *· */g, '·');
    return { text, kind };
  });
  if (node.name && node.city && node.name !== node.city) rows.unshift({ text: node.name });
  if (!rows.length) rows.push({ text: '节点内容待同步' });
  return rows;
}

function fallbackPositions(view, cards) {
  const count = cards.length, gap = 8;
  let best;
  for (let cols = 1; cols <= count; cols += 1) {
    const rows = Math.ceil(count / cols);
    const cellW = (view.w - gap * (cols - 1)) / cols;
    const cellH = (view.h - gap * (rows - 1)) / rows;
    if (cellW <= 0 || cellH <= 0) continue;
    const w = Math.floor(Math.min(244, cellW)), h = Math.floor(Math.min(190, cellH));
    const score = Math.min(w / 208, 1) * Math.min(h / 125, 1) + 0.001 * w * h / (244 * 190);
    if (!best || score > best.score) best = { cols, rows, w, h, cellW, cellH, score };
  }
  const positions = new Map();
  if (!best) return positions;
  const { cols, rows, w, h, cellW, cellH } = best;
  const slots = Array.from({ length: rows * cols }, (_, index) => ({
    x: view.x + index % cols * (cellW + gap) + (cellW - w) / 2,
    y: view.y + Math.floor(index / cols) * (cellH + gap) + (cellH - h) / 2, w, h,
  }));
  const pairs = cards.flatMap(({ id, anchor }) => slots.map(slot => ({ id, slot, distance: labelDistance(slot, anchor) })));
  const used = new Set();
  for (const { id, slot } of pairs.sort((a, b) => a.distance - b.distance)) {
    if (positions.has(id) || used.has(slot)) continue;
    positions.set(id, slot);
    used.add(slot);
  }
  return positions;
}


function makeCard(laya, layer, id) {
  const root = new laya.Sprite(), header = new laya.Text(), clip = new laya.Sprite(), body = new laya.Text();
  root.name = `sgs-remake-shanhe-node-${id}`;
  body.name = 'sgs-remake-shanhe-detail-text';
  header.name = 'sgs-remake-shanhe-detail-title';
  header.font = body.font = DETAIL_FONT;
  header.bold = body.bold = true;
  header.fontSize = 18;
  header.valign = 'middle';
  header.color = '#ffe0a0';
  header.overflow = 'hidden';
  body.color = '#fff5e4';
  body.fontSize = 16;
  body.leading = 3;
  body.wordWrap = true;
  for (const sprite of [root, header, clip, body]) {
    sprite.mouseEnabled = false;
    sprite.mouseThrough = true;
  }
  root.addChild(header);
  root.addChild(clip);
  clip.addChild(body);
  layer.addChild(root);
  return { root, header, clip, body, range: 0, key: '' };
}

function updateContent(card, node) {
  const { header, body } = card;
  const title = node.city || node.name || '节点信息';
  const rows = textLines(node), lines = rows.map(row => row.text).join('\n');
  if (header.text === title && body.text === lines) return;
  header.overflow = 'visible';
  header.text = title;
  body.wordWrap = false;
  body.text = rows.filter(row => row.kind === 'stats').map(row => row.text).join('\n');
  card.minimumWidth = Math.max(MIN_WIDTH, Math.min(184, Math.ceil(body.textWidth) + PAD * 2 + 2));
  body.text = lines;
  card.preferredWidth = Math.max(card.minimumWidth, Math.ceil(Math.max(header.textWidth, body.textWidth)) + PAD * 2 + 2);
  header.overflow = 'hidden';
  body.wordWrap = true;
  card.key = '';
  card.variants = null;
}

function sizeCard(laya, card, slot) {
  const { root, header, clip, body } = card;
  const key = `${slot.w}:${slot.h}`;
  if (key === card.key) return;
  card.key = key;
  body.width = Math.max(1, slot.w - PAD * 2);
  header.pos(PAD, 0);
  header.size(body.width, HEADING);
  body.typeset?.();
  const textHeight = Math.ceil(body.textHeight) + TEXT_BOTTOM;
  let bodyHeight = Math.min(textHeight, Math.max(1, slot.h - HEADING - PAD * 2));
  if (bodyHeight < textHeight && body.lines?.length > 1) {
    const lineStep = (body.textHeight + body.leading) / body.lines.length;
    const visibleRows = Math.floor((bodyHeight + body.leading) / lineStep);
    if (visibleRows > 0) bodyHeight = Math.ceil(visibleRows * lineStep - body.leading);
  }
  clip.pos(PAD, HEADING + PAD);
  clip.size(body.width, bodyHeight);
  clip.scrollRect = new laya.Rectangle(0, 0, body.width, bodyHeight);
  card.range = Math.max(0, Math.ceil(body.textHeight) - bodyHeight);
  const height = HEADING + PAD * 2 + bodyHeight;
  root.size(slot.w, height);
  root.graphics.clear();
  root.graphics.drawRect(0, 0, slot.w, height, '#1c1713', '#ad8b59', 1);
  root.graphics.drawRect(1, 1, slot.w - 2, HEADING - 1, '#3c2e20');
  root.graphics.drawLine(1, HEADING, slot.w - 1, HEADING, '#8e6d43', 1);
  if (card.range) root.graphics.drawLine(slot.w - PAD - 15, height - 4, slot.w - PAD, height - 4, '#a58352', 2);
}

export function createNodeDetails(runtime, layer, scene) {
  const { window } = runtime, laya = window.Laya;
  const cards = new Map();
  let entries = [], frame, measurement, openedAt, lastGeometry = '';

  function place() {
    const geometry = mapGeometry(window, layer, scene);
    if (!geometry) { layer.visible = false; lastGeometry = ''; return; }
    layer.visible = true;
    const { viewport, controls, buildings, unit } = geometry;
    const items = entries.flatMap(entry => {
      const anchor = geometry.bounds(entry.city);
      return anchor ? [{ ...entry, anchor }] : [];
    });
    const signature = JSON.stringify([viewport, controls, buildings, unit, geometry.sx, geometry.sy, items.map(({ node, anchor }) => [node.id, anchor])]);
    if (lastGeometry === signature) return;
    lastGeometry = signature;
    layer.graphics.clear();
    const specs = items.map(({ node, anchor }) => {
      let card = cards.get(node.id);
      if (!card) { card = makeCard(laya, layer, node.id); cards.set(node.id, card); }
      updateContent(card, node);
      // Moving anchors do not change text wrapping or the set of candidate sizes.
      if (card.variants && card.viewportW === viewport.w && card.viewportH === viewport.h)
        return { id: node.id, anchor, variants: card.variants, card };
      const sizes = new Map();
      for (const [w, h] of CARD_SIZES) {
        const size = { w: Math.min(Math.max(w, card.minimumWidth), viewport.w, card.preferredWidth), h: Math.min(h, viewport.h) };
        sizeCard(laya, card, size);
        const height = card.root.height;
        sizes.set(`${size.w}:${height}`, { w: size.w, h: height, scroll: card.range });
      }
      const variants = [...sizes.values()].sort((a, b) => a.scroll - b.scroll);
      card.variants = variants;
      card.viewportW = viewport.w;
      card.viewportH = viewport.h;
      return { id: node.id, anchor, variants, card };
    });
    const preferred = specs.map(spec => {
      const variants = spec.variants.filter(size => size.scroll === 0);
      return { ...spec, variants: variants.length ? variants : spec.variants.slice(0, 1) };
    });
    let positions = new Map(), longest = Infinity;
    for (const group of [preferred.map(spec => ({ ...spec, variants: spec.variants.slice(0, 1) })), preferred, specs]) {
      const candidates = placeNearNodes(geometry, group);
      if (candidates.size !== specs.length) continue;
      const distance = Math.max(0, ...specs.map(spec => labelDistance(candidates.get(spec.id), spec.anchor)));
      if (distance < longest) { positions = candidates; longest = distance; }
      if (longest <= 32) break;
    }
    if (positions.size < specs.length) positions = placeNearNodes(geometry, preferred, false);
    if (positions.size < specs.length) positions = placeNearNodes(geometry, specs, false);
    if (positions.size < specs.length) positions = fallbackPositions(viewport, specs);
    for (const { id, anchor, card } of specs) {
      const rect = positions.get(id);
      if (!rect) continue;
      const size = { ...rect, w: Math.min(rect.w, card.preferredWidth) };
      sizeCard(laya, card, size);
      positionOnMap(geometry, card.root, size);
      drawNodeConnector(layer, geometry, anchor, { ...size, h: card.root.height });
    }
    for (const [id, card] of cards) {
      if (!positions.has(id)) { card.root.destroy(true); cards.delete(id); }
    }
  }

  function tick(now) {
    openedAt ??= now;
    const elapsed = now - openedAt;
    for (const card of cards.values()) {
      if (!card.range) continue;
      const travel = card.range / speed * 1000;
      const position = Math.max(0, (elapsed % (2 * hold + travel)) - hold);
      const y = -Math.round(Math.min(card.range, position / travel * card.range));
      if (card.body.y !== y) card.body.y = y;
    }
    frame = window.requestAnimationFrame(tick);
  }

  function measure() {
    place();
    let scroll = false;
    for (const card of cards.values()) {
      if (card.range) scroll = true;
      else if (card.body.y) card.body.y = 0;
    }
    if (scroll && layer.visible) {
      if (frame == null) frame = window.requestAnimationFrame(tick);
    } else if (frame != null) {
      window.cancelAnimationFrame(frame);
      frame = undefined;
    }
  }

  return {
    show(next) {
      if (!next.length) { this.clear(); return; }
      entries = next;
      lastGeometry = '';
      measure();
      measurement ??= window.setInterval(measure, 250);
    },
    clear() {
      if (frame != null) window.cancelAnimationFrame(frame);
      if (measurement != null) window.clearInterval(measurement);
      measurement = frame = openedAt = undefined;
      entries = [];
      lastGeometry = '';
      layer.graphics.clear();
      for (const card of cards.values()) card.root.destroy(true);
      cards.clear();
    },
  };
}
