import { isNativePokerTable } from '@toolbox/src/shared/poker-table-mode.js';
import { originalRank, POKER_ZONE, RANKS, trackRemainingCards } from '@toolbox/src/plugins/poker-lobby/replay/remaining.js';
import { GU_HUO } from '@toolbox/src/plugins/poker-lobby/replay/skill-states.js';
import { createPokerReveals, createPokerRevealPresentation, pokerRevealPackets } from './poker-reveals.mjs';

const start = 'decodeMsgGameStart';
const snapshot = 'decodeMsgGameSnap';
const move = 'decodeMsgBroadcastMoveCard';
const play = 'decodeMsgBroadcastPlayCardShow';
const zone = 'decodeMsgBroadcastCardZoneType';
const over = 'decodeMsgGameOverNtf';
const { DECK, DISCARD, BOTTOM, HAND, OUTSIDE, PLAYED } = POKER_ZONE;
const retired = zone => zone === DISCARD || zone === PLAYED;

function physicalCards(raw) {
  const cards = new Map();
  for (const value of Array.isArray(raw) ? raw : []) {
    const data = value?.PokerCardData ?? value;
    const id = data?.card_id ?? value?.CardId;
    if (originalRank(id) && !data?.is_virtual) cards.set(id, { id });
  }
  return [...cards.values()];
}

export function createPokerRecorder() {
  const concealed = new Map();
  let tracker, fullHistory, hasSelfHand;
  function reset(fromStart = false) {
    tracker = trackRemainingCards();
    concealed.clear();
    fullHistory = fromStart;
    hasSelfHand = false;
  }
  reset();
  return {
    reset,
    receive(type, packet) {
      if (type === start) { reset(true); return; }
      if (type === snapshot || type === over) { reset(); return; }
      if (!fullHistory || !packet) return;
      if (type === play) {
        const cards = physicalCards(packet.cards);
        const seat = packet.seat_id ?? 0;
        const pending = concealed.get(seat);
        if (pending) {
          if (cards.length !== pending || (packet.card_num ?? cards.length) !== pending) return;
          concealed.delete(seat);
        }
        tracker.play(cards);
        return;
      }
      const from = packet.from_zone_info, to = packet.to_zone_info;
      const fromSeat = from?.seat_id ?? 0;
      const pending = from?.zone_type === PLAYED ? concealed.get(fromSeat) : undefined;
      if (type === zone && pending && packet.is_all === true && packet.opt_seat_id === 255) {
        const cards = physicalCards(packet.card_ids);
        if (cards.length === pending && (packet.card_num ?? cards.length) === pending) {
          tracker.play(cards);
          concealed.delete(fromSeat);
        }
        return;
      }
      if (type !== move || !from || !to || from.zone_type === to.zone_type
          || packet.move_type === 15 || packet.move_type === 16) return;
      const direct = Array.isArray(packet.card_ids) ? packet.card_ids : [];
      const fromVisible = from.zone_type === HAND && Array.isArray(packet.from_visible_hand_cards)
        ? packet.from_visible_hand_cards.map(item => item?.card) : [];
      const toVisible = to.zone_type === HAND && Array.isArray(packet.to_visible_hand_cards)
        ? packet.to_visible_hand_cards.map(item => item?.card) : [];
      const cards = physicalCards([...direct, ...fromVisible, ...toVisible]);
      const count = packet.card_num || direct.length || cards.length;
      const knownCount = cards.length + direct.filter(card => card?.is_virtual).length;
      const fromZone = from.zone_type, toZone = to.zone_type;
      const toSeat = to.seat_id ?? 0;
      // 蛊惑 can conceal an entire play until it is revealed or returned.
      if (fromZone === HAND && toZone === PLAYED && packet.spell_id === GU_HUO
          && fromSeat === toSeat && Number.isInteger(count) && count > 0 && knownCount === 0 && !concealed.has(toSeat)) {
        concealed.set(toSeat, count);
        return;
      }
      if (toZone === PLAYED && concealed.has(toSeat)) {
        fullHistory = false;
        return;
      }
      if (pending) {
        const returned = toZone === HAND && toSeat === fromSeat && packet.spell_id === GU_HUO;
        if (count !== pending || !returned && !(toZone === DISCARD && cards.length === pending)) {
          fullHistory = false;
          return;
        }
        concealed.delete(fromSeat);
        if (returned) return;
      }
      const betweenRetired = retired(fromZone) && retired(toZone);
      const available = toZone === DECK || toZone === HAND || toZone === BOTTOM || toZone === OUTSIDE;
      if (count > knownCount && !betweenRetired && (retired(toZone) || retired(fromZone) && available)) {
        // An incomplete discard/return makes exact ranks unknowable. A later
        // fresh deal re-establishes the count; no guesses after reconnect.
        fullHistory = false;
        return;
      }
      // Poker's outside zone can temporarily hold cards for a skill prompt.
      // A transfer between retired zones never changes which ranks are out of play.
      tracker.move(fromZone === OUTSIDE ? 0 : fromZone, toZone === OUTSIDE ? 0 : toZone, cards, cards.length);
    },
    counts(seat) {
      if (!fullHistory || concealed.size || !seat) return null;
      const hand = physicalCards(seat.HandCards);
      const handCount = Number(seat.HandCardCount);
      if (!Number.isInteger(handCount) || hand.length !== handCount) return null;
      if (handCount > 0) hasSelfHand = true;
      return hasSelfHand ? tracker.counts(hand) : null;
    },
  };
}

const barWidth = 540;
const barHeight = 62;
const column = barWidth / RANKS.length;
const topInset = 8;
const bottomCardsLeft = 224;
const cardGap = 14;

function moveBottomCards(saved, node, x, y) {
  // Native resize can reapply the stock coordinates before our next render.
  if (node.x !== saved.movedX) saved.x = node.x;
  if (node.y !== saved.movedY) saved.y = node.y;
  saved.movedX = x;
  saved.movedY = y;
  if (node.x !== x || node.y !== y) node.pos(x, y);
}

function addCountBar(Laya, container) {
  const box = new Laya.Sprite();
  box.name = 'sgsol-remake-poker-recorder';
  box.size(barWidth, barHeight);
  box.mouseEnabled = false;
  box.graphics.drawRect(0, 0, barWidth, barHeight, '#221b15', '#997343', 1);
  box.graphics.drawLine(0, 26, barWidth, 26, '#664c30', 1);
  const cells = RANKS.map(([rank, label], index) => {
    const labelAt = (value, y, fontSize, color) => {
      const text = new Laya.Text();
      text.text = value;
      text.fontSize = fontSize;
      text.color = color;
      text.align = 'center';
      text.valign = 'middle';
      text.size(column, y === 0 ? 26 : 36);
      text.pos(index * column, y);
      box.addChild(text);
      return text;
    };
    labelAt(label, 0, 17, '#e4bd7f');
    return [rank, labelAt('—', 26, 26, '#fff0cf')];
  });
  container.addChild(box);
  return {
    get destroyed() { return box.destroyed; },
    update(width, scale, counts) {
      box.scale(scale, scale);
      box.pos((width - barWidth * scale) / 2, topInset);
      for (const [rank, text] of cells) {
        text.text = counts == null ? '—' : String(counts[rank]);
        text.color = counts?.[rank] === 0 ? '#a9977c' : '#fff0cf';
      }
    },
    destroy() { if (!box.destroyed) box.destroy(true); },
  };
}

export function installPoker(runtime) {
  const { window } = runtime;
  const Laya = window.Laya;
  const recorder = createPokerRecorder();
  const reveals = createPokerReveals();
  const nativeReveals = createPokerRevealPresentation(runtime, reveals);
  let scene, container, bar, bottomCards, proxy, seat, frame = 0;
  let removePackets = [];
  let removeSeatListener;

  function restoreBottomCards() {
    if (!bottomCards) return;
    const { node, x, y, movedX, movedY } = bottomCards;
    if (!node.destroyed) node.pos(node.x === movedX ? x : node.x, node.y === movedY ? y : node.y);
    bottomCards = null;
  }

  function destroyBar() {
    restoreBottomCards();
    bar?.destroy();
    container = bar = null;
  }

  function syncScene() {
    const current = runtime.scene();
    const next = isNativePokerTable(current) && !runtime.game?.IsViewerOrReplay?.() ? current : null;
    if (scene !== next) {
      if (scene) recorder.reset();
      reveals.reset();
      nativeReveals.clear(true);
      scene = next;
      destroyBar();
    }
  }

  function render() {
    frame = 0;
    syncScene();
    syncPacketSource(scene);
    const game = runtime.game;
    const id = game?.SelfSeatIndex;
    const ownSeat = scene && Number.isInteger(id) && id >= 0 && id < 255 ? game.GetSeat?.(id) : null;
    if (ownSeat !== seat) {
      removeSeatListener?.();
      nativeReveals.clear(true);
      seat = ownSeat;
      removeSeatListener = runtime.on(seat, 'CARD_COUNT_CHANGED', schedule);
    }
    nativeReveals.render(scene, ownSeat);
    const nextContainer = scene?.pokerDdzContainer;
    const width = nextContainer?.width || scene?.width || Laya.stage.width;
    if (!runtime.enabled('pokerRecorder') || !nextContainer || nextContainer.destroyed || !(width > 0)) {
      destroyBar();
      return;
    }
    if (!bar || bar.destroyed || container !== nextContainer) {
      destroyBar();
      container = nextContainer;
      bar = addCountBar(Laya, container);
    }
    const node = container.dizhuCard;
    if (bottomCards?.node !== node) restoreBottomCards();
    let scale = Math.min(1, (width - 2 * cardGap) / barWidth);
    if (node && !node.destroyed && node.width > 0) {
      bottomCards ??= { node, x: node.x, y: node.y };
      const sideScale = (width - 2 * (bottomCardsLeft + node.width + cardGap)) / barWidth;
      const sideBySide = sideScale >= .8;
      if (sideBySide) scale = Math.min(scale, sideScale);
      const x = Math.min(bottomCardsLeft, Math.max(0, width - node.width - cardGap));
      moveBottomCards(bottomCards, node, x, sideBySide ? topInset : topInset + barHeight * scale + cardGap);
    }
    bar.update(width, Math.max(0, scale), recorder.counts(ownSeat));
  }

  function schedule() {
    if (!frame) frame = window.requestAnimationFrame(render);
  }

  function syncPacketSource(tableScene) {
    let next;
    try {
      next = tableScene?.gameManager?.proxy || runtime.classes.DailySignWindow?.prototype?.loginMgr?.proxy
        || runtime.fallbackServerProxy?.();
    } catch { return; }
    if (next !== proxy) {
      for (const remove of removePackets) remove();
      if (proxy) {
        recorder.reset();
        reveals.reset();
        nativeReveals.clear(true);
      }
      proxy = next;
      removePackets = [start, snapshot, move, play, zone, over, ...pokerRevealPackets].map(type => runtime.on(proxy, type, event => {
        syncScene();
        const packet = event?.Protocol?.Data?.ProtoObj ?? event?.Protocol?.ProtoObj ?? event?.ProtoObj;
        recorder.receive(type, packet);
        if (scene) reveals.receive(type, packet, runtime.game?.SelfSeatIndex);
        schedule();
      }));
    }
  }

  function update() {
    syncScene();
    syncPacketSource(scene);
    schedule();
  }

  runtime.on(runtime.dispatcher, 'EXECUTE_SWITCH_SCENE', update);
  runtime.on(runtime.dispatcher, Laya.Event.RESIZE, schedule);
  runtime.on(Laya.stage, Laya.Event.RESIZE, schedule);
  runtime.onSettings(schedule);
  const table = runtime.classes.PokerTableGameScene?.prototype;
  runtime.patch(table, 'createChildren', original => function (...args) {
    const result = Reflect.apply(original, this, args);
    syncPacketSource(this);
    schedule();
    return result;
  });
  runtime.patch(table, 'ReInit', original => function (...args) {
    const result = Reflect.apply(original, this, args);
    schedule();
    return result;
  });
  runtime.cleanup(() => {
    if (frame) window.cancelAnimationFrame(frame);
    nativeReveals.clear(true);
    destroyBar();
  });
  update();
}
