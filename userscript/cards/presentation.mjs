import { deckComposition, indexHandCards, observedHandCandidates, sortCards, yichengDisplayCards, zoneKey } from '@toolbox/src/plugins/cards/model.js';
import { nativeSeat, nativeSeatId } from '@toolbox/src/core/seat.js';
import { publicHandCount } from './public-hands.mjs';
import { CARD_SUITS } from '@toolbox/src/shared/card-miniatures.js';
import { isNativeNodeVisibleOnStage } from '@toolbox/src/shared/native-tree.js';
import { boundsIn } from '../peixiu/layout.mjs';

const REVEAL_FULL_CARDS = 5;
const REVEAL_PARTIAL_CARD = 0.75;
const REVEAL_GAP = 2;
const REVEAL_HEIGHT = 30;
const SOURCE_ROW = 14;
const RANKS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const RECORD_WIDTH = 40;
const RECORD_HEIGHT = 58;
const RECORD_STEP = 46;
// Classic abbreviations that differ from the first two characters.
const SHORT_NAMES = {
  普通杀: '普杀', 火焰杀: '火杀', 雷电杀: '雷杀', 冰霜杀: '冰杀', 过河拆桥: '过拆', 乐不思蜀: '乐',
  诸葛连弩: '连弩', 雌雄双股剑: '双股', 联军盛宴: '盛宴', 树上开花: '开花',
};
const ORDER_NAMES = { time: '先后', suit: '花色', type: '类别', number: '点数' };
const ORDERS = Object.keys(ORDER_NAMES);
const LISTS = [['stats', '本轮未见', '未见 / 总数'], ['yicheng', '易城展示', '待结算'], ['top', '牌堆顶', '最顶在左'],
  ['bottom', '牌堆底', '最底在右'], ['discard', '本回合弃牌', '新的在右']];
const ROW_HEIGHT = 83;
const UNKNOWN_PILE_CARD = { name: '未知', uncertain: true };

function label(laya, owner, text, x, y, width, height, style = {}) {
  const node = new laya.Text();
  Object.assign(node, { text, color: '#44321f', fontSize: 21, wordWrap: false, valign: 'middle',
    mouseEnabled: false, mouseThrough: true, ...style });
  node.pos(x, y);
  node.size(width, height);
  owner.addChild(node);
  return node;
}

function paintCard(laya, owner, { name, suit, number, uncertain }, x, y, width, height, compact = false) {
  const color = uncertain ? '#555b63' : '#252018';
  const fill = uncertain ? '#d1d3d5' : '#fff9e9';
  const border = '#988568';
  const radius = compact ? 2 : 4;
  const midpoint = Math.floor(height / 2);
  const faceX = x + 0.5, faceY = y + 0.5, w = width - 1, h = height - 1;
  const graphics = owner.graphics;
  if (typeof graphics.drawPath === 'function') {
    graphics.drawPath(faceX, faceY, [
      ['moveTo', radius, 0], ['arcTo', w, 0, w, radius, radius],
      ['arcTo', w, h, w - radius, h, radius], ['arcTo', 0, h, 0, h - radius, radius],
      ['arcTo', 0, 0, radius, 0, radius], ['closePath'],
    ], { fillStyle: fill }, { strokeStyle: border, lineWidth: 1 });
  } else graphics.drawRect(faceX, faceY, w, h, fill, border, 1);
  graphics.drawRect(x + 1, y + midpoint, width - 2, 1, '#d8c7a6');

  const nameSize = compact ? Math.max(6, Math.min(13, Math.floor((width - 4) / 2))) : 15;
  const rankSize = compact ? Math.min(12, nameSize) : 17;
  const rank = `${uncertain ? '?' : ''}${CARD_SUITS[suit] ?? ''}${RANKS[number] ?? ''}`;
  const rankText = label(laya, owner, rank, x + 1, y + 1, width - 2, midpoint - 1, {
    align: 'center', fontSize: rankSize, bold: true,
    color: !uncertain && (suit === 1 || suit === 2) ? '#b72a24' : color,
  });
  rankText.name = 'sgs-remake-card-rank';
  const title = SHORT_NAMES[name] ?? (/^卡牌 \d+$/.test(name) ? '未知' : Array.from(name ?? '').slice(0, 2).join(''));
  const nameText = label(laya, owner, title, x + 2, y + midpoint + 1, width - 4, height - midpoint - 2, {
    align: 'center', fontSize: nameSize, bold: true, color, overflow: 'hidden',
  });
  nameText.name = 'sgs-remake-card-name';
}

function nodeContains(ancestor, node) {
  for (let i = 0; node && i < 64; i++, node = node.parent) if (node === ancestor) return true;
  return false;
}

function deckEntryBounds(round) {
  const count = round?.lessCardLabel;
  if (!count || !(count.width > 0 && count.height > 0 && round.width > 0 && round.height > 0)) return null;
  const trailing = [round.roundTxt?.x, round.leftTimeTxt?.x].filter(x => Number.isFinite(x) && x > 0);
  // The left column contains both the deck icon and the number. The round and
  // timer labels mark the right edge in both layouts of the native widget.
  const width = Math.min(round.width, trailing.length ? Math.min(...trailing) : count.x + count.width + 1);
  return width > 0 ? { width, height: round.height } : null;
}

function createRevealScroll(runtime) {
  const { window } = runtime, laya = window.Laya, stage = laya.stage;
  let drag = null;
  const touchId = event => event?.nativeEvent?.changedTouches ? event.touchId : null;

  function scroll(box, offset) {
    box.offset = Math.max(0, Math.min(box.maxOffset, offset));
    box.content.pos(-box.offset, 0);
  }

  function stop(box) {
    if (!drag || (box && drag.box !== box)) return;
    const { box: active, captured } = drag;
    drag = null;
    if (captured && laya.MouseManager?.instance?._captureSp === active.root) active.root.releaseMouseEvent();
  }

  function point(event) {
    const x = event?.stageX ?? stage.mouseX, y = event?.stageY ?? stage.mouseY;
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }

  function move(event) {
    if (!drag || drag.id !== touchId(event)) return;
    event?.stopPropagation?.();
    const position = point(event);
    if (!position) return;
    const { box, last } = drag;
    const before = box.root.globalToLocal(new laya.Point(last.x, last.y));
    const after = box.root.globalToLocal(new laya.Point(position.x, position.y));
    const dx = before.x - after.x;
    if (!drag.moved && Math.abs(dx) < 3) return;
    drag.moved = true;
    drag.last = position;
    scroll(box, box.offset + dx);
  }

  function end(event) {
    if (!drag || drag.id !== touchId(event)) return;
    event?.stopPropagation?.();
    if (event?.nativeEvent?.type !== 'touchcancel') move(event);
    stop();
  }

  runtime.on(stage, laya.Event.MOUSE_MOVE ?? 'mousemove', move);
  runtime.on(stage, laya.Event.MOUSE_UP ?? 'mouseup', end);
  function outsideEnd(event) {
    if (!drag) return;
    const ids = event.changedTouches ? Array.from(event.changedTouches).map(touch => touch.identifier) : [null];
    if (!ids.includes(drag.id) || (drag.id === null && event.button !== 0)) return;
    const active = drag;
    // Canvas releases are handled first by Laya. Releases outside it still clear capture.
    window.queueMicrotask(() => { if (drag === active) stop(); });
  }
  const blur = () => stop();
  for (const [event, listener] of [['mouseup', outsideEnd], ['touchend', outsideEnd], ['touchcancel', outsideEnd], ['blur', blur]]) {
    window.addEventListener?.(event, listener);
    runtime.cleanup(() => window.removeEventListener?.(event, listener));
  }

  function create(id, owner) {
    const root = new laya.Sprite();
    root.name = `sgs-remake-known-hand-${id}`;
    root.mouseEnabled = false;
    root.mouseThrough = false;
    owner.addChild(root);
    const clip = new laya.Sprite(), content = new laya.Sprite();
    clip.name = 'sgs-remake-known-hand-viewport';
    content.name = 'sgs-remake-known-hand-cards';
    clip.mouseEnabled = content.mouseEnabled = false;
    root.addChild(clip);
    clip.addChild(content);
    const box = { root, clip, content, key: '', offset: 0, maxOffset: 0, step: 0 };
    const consume = event => event?.stopPropagation?.();
    const releases = [runtime.on(root, laya.Event.MOUSE_DOWN, event => {
      consume(event);
      if (drag || !box.maxOffset || event?.nativeEvent?.button > 0) return;
      const last = point(event);
      if (!last) return;
      const mouse = laya.MouseManager?.instance;
      if (mouse?._captureSp && mouse._captureSp !== root) return;
      const captured = !!mouse && typeof root.captureMouseEvent === 'function';
      if (captured) root.captureMouseEvent(true);
      drag = { box, id: touchId(event), last, captured, moved: false };
    }), runtime.on(root, laya.Event.MOUSE_MOVE ?? 'mousemove', move), runtime.on(root, laya.Event.MOUSE_UP ?? 'mouseup', end),
    runtime.on(root, laya.Event.CLICK, consume), runtime.on(root, laya.Event.DOUBLE_CLICK ?? 'doubleclick', consume)];
    box.destroy = () => {
      stop(box);
      for (const release of releases) release?.();
      if (!root.destroyed) root.destroy(true);
    };
    return box;
  }

  function paint(box, items, width, columns) {
    const key = JSON.stringify([items, width, columns]);
    if (key === box.key) return;
    box.key = key;
    const chip = (width - columns * REVEAL_GAP) / (columns + REVEAL_PARTIAL_CARD);
    const step = chip + REVEAL_GAP;
    const contentWidth = step * items.length - REVEAL_GAP;
    const viewport = Math.min(contentWidth, width);
    const offset = box.step ? box.offset * step / box.step : box.offset;
    box.step = step;
    box.maxOffset = Math.max(0, contentWidth - viewport);
    const height = REVEAL_HEIGHT + (items.some(card => card.source) ? SOURCE_ROW : 0);
    box.root.size(viewport, height);
    box.root.mouseEnabled = box.maxOffset > 0;
    box.clip.scrollRect = new laya.Rectangle(0, 0, viewport, height);
    box.content.size(contentWidth, height);
    box.content.destroyChildren();
    box.content.graphics.clear();
    for (const [index, card] of items.entries()) {
      paintCard(laya, box.content, card, index * step, 0, chip, REVEAL_HEIGHT, true);
      if (card.source) {
        const text = Array.from(card.source);
        const fit = Math.floor(chip / 9);
        label(laya, box.content, text.length <= fit ? card.source : text.slice(0, Math.max(0, fit - 1)).join('') + '…',
          index * step, REVEAL_HEIGHT, chip, SOURCE_ROW, { align: 'center', fontSize: 9, color: '#ffe197', bgColor: '#312315' });
      }
    }
    if (!box.maxOffset) stop(box);
    scroll(box, offset);
  }

  return { create, paint };
}

function revealLayout(runtime, scene, state, getMeta, owner, boxes, scroller, source, hands) {
  const laya = runtime.window.Laya, stage = laya.stage;
  const visible = new Set();
  const columns = runtime.setting?.('revealColumns') ?? REVEAL_FULL_CARDS;
  owner.alpha = (runtime.setting?.('revealOpacity') ?? 100) / 100;
  const hand = scene.SelfSeatUi?.cardContainer, rect = hand?.HandCardRect ?? hand?.handCardRect;
  const handBox = hand?.cardUis?.length && rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)
    && boundsIn(laya, owner, hand, rect);
  for (const seat of scene.seatContainer.seatUIs || []) {
    const id = nativeSeatId(seat), anchor = seat?.stateContainer ?? seat?.seatAvatar;
    if (id === undefined || id === state.selfSeatId || state.seats[id]?.dead || nativeSeat(seat)?.IsDead ||
        !isNativeNodeVisibleOnStage(anchor, stage) || !(anchor.width > 0 && anchor.height > 0)) continue;
    const known = hands.get(zoneKey(5, id))?.known ?? [];
    const candidates = observedHandCandidates(state, id, hands);
    const zone = state.zones[zoneKey(5, id)];
    const count = publicHandCount(nativeSeat(seat)?.HandCardCount) ?? (zone?.countExact ? zone.count : null);
    if (count !== null && known.length > count) continue;
    // A group of alternatives that cannot all fit should not look like extra hand cards.
    const possible = count !== null && candidates.length + known.length > count ? [] : candidates;
    if (!known.length && !possible.length) continue;
    const clip = anchor.scrollRect, left = clip?.x ?? 0, bottom = (clip?.y ?? 0) + (clip?.height ?? anchor.height) + 4;
    const p = owner.globalToLocal(anchor.localToGlobal(new laya.Point(left, bottom)));
    const q = owner.globalToLocal(anchor.localToGlobal(new laya.Point(left + (clip?.width ?? anchor.width), bottom)));
    const width = q.x - p.x;
    if (width <= columns * REVEAL_GAP + 24 || ![p.x, p.y, width].every(Number.isFinite)) continue;
    // Place the entire scroll target outside our hand, including its hit area.
    // Work in scene coordinates so stage scaling and rotation apply to both.
    let y = p.y;
    if (handBox && p.x < handBox.right && p.x + width > handBox.left &&
        y < handBox.bottom && y + REVEAL_HEIGHT + SOURCE_ROW > handBox.top) {
      const above = owner.globalToLocal(anchor.localToGlobal(new laya.Point(left, clip?.y ?? 0)));
      y = above.y - REVEAL_HEIGHT - SOURCE_ROW - 4;
      if (!Number.isFinite(y) || y < 0 || y + REVEAL_HEIGHT + SOURCE_ROW > handBox.top) continue;
    }
    let box = boxes.get(id);
    visible.add(id);
    if (!box) {
      box = scroller.create(id, owner);
      boxes.set(id, box);
    }
    const items = [...known.map(card => [card, false]), ...possible.map(card => [card, true])]
      .map(([card, uncertain]) => ({ ...getMeta(card), uncertain, source: source?.(state, card, uncertain)?.brief }));
    box.root.pos(p.x, y);
    scroller.paint(box, items, width, columns);
  }
  for (const [id, box] of boxes) if (!visible.has(id)) { box.destroy(); boxes.delete(id); }
}

export function createCardPresentation(runtime, getMeta, getState, readCount, source, getRemainingSlash) {
  const laya = runtime.window.Laya, stage = laya.stage;
  let scene, entry, entryOwner, releaseEntry, revealOwner, modal, releaseOutside, order = 'time', groupBy = 'name';
  const boxes = new Map(), revealScroll = createRevealScroll(runtime);
  let hands, handSeq;

  function clearReveal() {
    for (const box of boxes.values()) box.destroy();
    if (revealOwner && !revealOwner.destroyed) revealOwner.destroy(true);
    revealOwner = hands = null;
    boxes.clear();
  }

  function close() {
    if (!modal) return;
    modal.releaseGroup?.();
    const { root, releaseButton } = modal;
    modal = null;
    releaseOutside?.();
    releaseOutside = null;
    releaseButton?.();
    if (!root.destroyed) root.destroy(true);
  }

  function clearEntry() {
    close();
    releaseEntry?.();
    releaseEntry = null;
    if (entry && !entry.destroyed) entry.destroy(true);
    entry = entryOwner = null;
  }

  function placeWindow() {
    const root = modal?.root;
    if (!root) return;
    const scale = Math.min(1, (stage.width - 24) / root.width, (stage.height - 24) / root.height);
    if (!(scale > 0)) return;
    root.scale(scale, scale);
    root.pos((stage.width - root.width * scale) / 2, (stage.height - root.height * scale) / 2);
  }

  function paintDeck() {
    if (!modal) return;
    const current = getState(), pile = current.zones[zoneKey(1)], count = readCount(scene?.gameRoundInfo) ?? current.deckRemaining;
    const now = Date.now();
    // Native counts, slash limits and viewport can change independently of the journal.
    const repaint = modal.seq !== current.lastSeq || modal.groupBy !== groupBy || modal.order !== order || now >= modal.retryAt;
    const data = repaint && { yicheng: yichengDisplayCards(current), top: pile?.top ?? [], bottom: pile?.bottom ?? [], discard: current.discardTurn };
    const showExchange = repaint ? data.yicheng.length > 0 : modal.showExchange;
    if (modal.showExchange !== showExchange) {
      modal.showExchange = showExchange;
      const { root } = modal;
      let y = 59;
      for (const row of modal.rows) {
        row.group.visible = row.kind !== 'yicheng' || showExchange;
        if (!row.group.visible) continue;
        row.group.pos(0, y);
        y += ROW_HEIGHT;
      }
      for (const node of [root, root.bgSprite, root.windowBg, root.contentSprite]) node.size(700, y + 18);
      modal.title = null;
    }
    placeWindow();
    let title = count == null ? '牌堆记录' : `牌堆记录 · 剩余 ${count} 张`;
    const seat = nativeSeat(scene?.SelfSeatUi);
    if (seat?.InDealRound && !seat.IsDead && !scene.IsViewer && seat.IsSelf !== false) {
      const left = getRemainingSlash?.();
      title += left === Infinity ? ' · 出杀不限' : Number.isSafeInteger(left) ? ` · 可出杀 ${left} 次` : ' · 出杀次数未知';
    }
    if (modal.title !== title) { modal.title = title; modal.root.Title = title; }
    if (!repaint) return;
    const stats = deckComposition(current, groupBy, getMeta);
    // Missing native card definitions are retried by getMeta after 1500 ms.
    modal.seq = current.lastSeq;
    modal.groupBy = groupBy;
    modal.order = order;
    modal.retryAt = now + 1500;
    for (const row of modal.rows) {
      if (row.kind === 'stats') {
        const key = JSON.stringify([groupBy, stats.complete, stats.rows.map(r => [r.key, r.unseen, r.total])]);
        if (row.key === key) continue;
        row.key = key;
        row.faces.destroyChildren();
        row.empty.visible = !stats.available;
        row.caption.text = stats.complete ? '未见 / 总数' : '记录不全 · 仅参考';
        if (modal.group) modal.group.label = '按' + ({ name: '牌名', number: '点数', suit: '花色' })[groupBy];
        let x = 2;
        for (const item of stats.rows) {
          const name = (groupBy === 'suit' ? CARD_SUITS[item.key] : groupBy === 'number' ? RANKS[item.key] : item.key) || '未知';
          const width = Math.max(60, Array.from(name).length * 15 + 10);
          label(laya, row.faces, name, x, 5, width, 25, { align: 'center', fontSize: 15, bgColor: '#eee0c5' });
          label(laya, row.faces, item.unseen + ' / ' + item.total, x, 30, width, 25,
            { align: 'center', fontSize: 15, bold: true, color: item.unseen ? '#44321f' : '#907f68', bgColor: '#fff9e9' });
          x += width + 4;
        }
        row.contents.size(Math.max(row.scroll.width, x), 60);
        row.scroll.refresh?.();
        continue;
      }
      let ids = data[row.kind];
      if (row.kind === 'discard') ids = sortCards(ids, order, getMeta);
      if (row.kind === 'bottom') ids = ids.slice().reverse();
      const cards = ids.map(id => id == null ? UNKNOWN_PILE_CARD : getMeta(id));
      const key = JSON.stringify([cards, row.kind === 'discard' ? order : '']);
      if (key === row.key) continue;
      row.key = key;
      if (row.kind === 'discard' && modal.sort) modal.sort.label = `排序 · ${ORDER_NAMES[order]}`;
      row.faces.destroyChildren();
      row.caption.text = `${cards.length} 张 · ${row.kind === 'discard' && order !== 'time' ? `${ORDER_NAMES[order]}排序` : row.direction}`;
      row.empty.visible = !cards.length;
      row.contents.size(Math.max(row.scroll.width, RECORD_STEP * cards.length), RECORD_HEIGHT + 8);
      for (const [index, card] of cards.entries()) {
        const face = new laya.Sprite();
        face.name = ids[index] == null ? 'sgs-remake-deck-unknown-slot' : `sgs-remake-deck-card-${ids[index]}`;
        face.mouseEnabled = false;
        face.pos(index * RECORD_STEP + 3, 4);
        face.size(RECORD_WIDTH, RECORD_HEIGHT);
        row.faces.addChild(face);
        paintCard(laya, face, card, 0, 0, RECORD_WIDTH, RECORD_HEIGHT);
      }
      row.scroll.refresh?.();
    }
  }

  function open(event) {
    event?.stopPropagation?.();
    if (modal) return;
    const { ConfirmWindow, SgsAppTabButton } = runtime.classes;
    if (!scene || !runtime.enabled('deckHistory') || !ConfirmWindow || !laya.Panel) return;
    const View = class extends ConfirmWindow { createModalBg() {} };
    const root = new View();
    root.name = 'sgs-remake-deck-history';
    root.zOrder = 2147483400;
    root.size(700, 326);
    root.closeBtnHandler = close;
    root.addCloseBtn();
    modal = { root, rows: [] };
    try {
      for (const [kind, title, direction] of LISTS) {
        const group = new laya.Sprite();
        root.contentSprite.addChild(group);
        label(laya, group, title, 28, 0, 130, 27, { fontSize: 22, bold: true });
        const caption = label(laya, group, '', 28, 28, 143, 22, { fontSize: 15, color: '#79664b' });
        const scroll = new laya.Panel();
        scroll.pos(173, 0);
        scroll.size(504, 68);
        scroll.hScrollBarSkin = '';
        if (scroll.hScrollBar) scroll.hScrollBar.visible = false;
        group.addChild(scroll);
        const contents = new laya.Sprite();
        contents.name = `sgs-remake-deck-row-${kind}`;
        scroll.addChild(contents);
        const empty = label(laya, contents, kind === 'discard' ? '暂无记录的弃牌' : '暂无已知牌', 10, 0, 310, 66,
          { color: '#79664b', fontSize: 19 });
        const faces = new laya.Sprite();
        contents.addChild(faces);
        modal.rows.push({ kind, direction, group, caption, scroll, contents, empty, faces, key: '' });
        if (!['stats', 'discard'].includes(kind) || !SgsAppTabButton) continue;
        const sort = new SgsAppTabButton();
        sort.init?.();
        sort.pos(28, 51);
        sort.size(121, 29);
        sort.labelSize = 15;
        sort.name = 'sgs-remake-' + kind + '-sort';
        group.addChild(sort);
        if (kind === 'stats') {
          modal.group = sort;
          modal.releaseGroup = runtime.on(sort, laya.Event.CLICK, click => {
            click?.stopPropagation?.();
            groupBy = ({ name: 'suit', suit: 'number', number: 'name' })[groupBy];
            scroll.scrollTo?.(0, 0);
            paintDeck();
          });
          continue;
        }
        modal.sort = sort;
        modal.releaseButton = runtime.on(sort, laya.Event.CLICK, click => {
          click?.stopPropagation?.();
          order = ORDERS[(ORDERS.indexOf(order) + 1) % ORDERS.length];
          paintDeck();
        });
      }
      stage.addChild(root);
      releaseOutside = runtime.on(stage, laya.Event.MOUSE_DOWN, click => {
        if (!nodeContains(root, click?.target) && !nodeContains(entry, click?.target)) close();
      });
      paintDeck();
    } catch (error) {
      close();
      throw error;
    }
  }

  function update(next) {
    if (scene !== next) { clearEntry(); clearReveal(); scene = next; }
    if (!scene) return;
    const round = scene.gameRoundInfo, target = deckEntryBounds(round);
    if (runtime.enabled('deckHistory') && target &&
        isNativeNodeVisibleOnStage(round, stage)) {
      if (entryOwner !== round || entry?.destroyed) {
        clearEntry();
        entry = new laya.Sprite();
        entry.name = 'sgs-remake-deck-count-entry';
        entry.mouseEnabled = true;
        entry.mouseThrough = false;
        entryOwner = round;
        round.addChild(entry);
        releaseEntry = runtime.on(entry, laya.Event.CLICK, open);
      }
      if (!entry.hitArea || entry.width !== target.width || entry.height !== target.height) {
        entry.size(target.width, target.height);
        entry.hitArea = new laya.Rectangle(0, 0, target.width, target.height);
      }
      paintDeck();
    } else if (entry) clearEntry();
    const seatContainer = scene.seatContainer;
    if (runtime.enabled('knownHands') && seatContainer && !seatContainer.destroyed) {
      if (!revealOwner || revealOwner.destroyed || revealOwner.parent !== scene) {
        clearReveal();
        revealOwner = new laya.Sprite();
        revealOwner.name = 'sgs-remake-known-hands';
        revealOwner.mouseEnabled = true;
        revealOwner.mouseThrough = true;
        // Keep Laya from enabling hit testing on the entire native seat container.
        scene.addChild(revealOwner);
      }
      // Draw over seat status tips while staying below the table's next layer.
      revealOwner.zOrder = (seatContainer.zOrder ?? 0) + 0.5;
      const state = getState();
      if (!hands || state.lastSeq !== handSeq) {
        hands = indexHandCards(state);
        handSeq = state.lastSeq;
      }
      revealLayout(runtime, scene, state, getMeta, revealOwner, boxes, revealScroll, source, hands);
    } else if (revealOwner) clearReveal();
  }

  return { update, reset() { clearEntry(); clearReveal(); scene = null; } };
}
