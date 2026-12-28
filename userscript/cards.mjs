import { nativeSeat, nativeSeatId, nativeSeatOccupied } from '@toolbox/src/core/seat.js';
import { createStableAttack } from '@toolbox/src/core/stable-attack.js';
import { read } from '@toolbox/src/shared/safe-read.js';
import { CARD_JOURNAL_EVENTS, cardIds, initialState, metadata, reduceLive } from '@toolbox/src/plugins/cards/model.js';
import { createSkillCounts } from '@toolbox/src/plugins/cards/skill-counts.js';
import { createCountdowns } from '@toolbox/src/plugins/cards/countdowns.js';
import { isNativePokerTable } from '@toolbox/src/shared/poker-table-mode.js';
import { createRemakeNativeTheme } from './native-theme.mjs';
import { projectCardMessage } from './cards/packets.mjs';
import { createCardPresentation } from './cards/presentation.mjs';
import { exceedsPublicHand, reconcilePublicHands } from './cards/public-hands.mjs';
import { createSourceTags } from '@toolbox/src/plugins/cards/source-tags.js';
import { createSourceReader } from '@toolbox/src/plugins/cards/source-description.js';
import { createHandSort } from './cards/sort.mjs';

const NATIVE_MESSAGES = ['GsCStartGameRep', 'MsgNtfUseCardType', ...CARD_JOURNAL_EVENTS.filter(type => !type.startsWith('toolbox:'))];
const nativeCard = (classes, id) => classes.NormalCard?.GetInstance?.(id, false);
const cardIsVisible = card => card?.IsHide !== true && card?.isHide !== true;
const readCount = round => {
  const count = round?.cardnum ?? round?.lessCardLabel?.text;
  if (count === '' || count == null) return null;
  const n = Number(count);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};

function battleScene(scene) {
  return scene && !scene.destroyed && !isNativePokerTable(scene) && (scene.SelfSeatUi || scene.seatContainer?.seatUIs) ? scene : null;
}

const readSelfSeatId = (scene, context) => nativeSeatId(scene?.SelfSeatUi) ?? context?.SelfSeatIndex;

function makeSnapshot(scene, context) {
  const self = scene.SelfSeatUi, selfSeatId = readSelfSeatId(scene, context);
  const selfSeat = nativeSeat(self);
  const ownHand = selfSeat?.HandCards ?? self?.cardContainer?.cardUis?.map(ui => ui?.Card);
  const emptySeatIds = [], seats = [];
  for (const ui of scene.seatContainer?.seatUIs ?? []) {
    if (!ui || ui.destroyed) continue;
    const seatId = nativeSeatId(ui), seat = nativeSeat(ui);
    if (seatId === undefined || !seat) continue;
    if (!nativeSeatOccupied(ui)) { emptySeatIds.push(seatId); continue; }
    // The engine's HandCards/HandCardIDs on other seats are deliberately unread.
    const knownHandCardIds = cardIds(Array.isArray(seat.HandShowCards)
      ? seat.HandShowCards.filter(cardIsVisible) : seat.HandShowCardIDs);
    seats.push({ seatId, dead: seat.IsDead, handCount: seat.HandCardCount, knownHandCardIds });
  }
  return { inGame: true, sceneName: scene.SceneName, modeId: context?.GetModeVO?.()?.ModeID,
    selfSeatId, ...(Array.isArray(ownHand) && { handCardIds: cardIds(ownHand) }), emptySeatIds, seats };
}

function sameIds(a, b) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sameSnapshot(a, b) {
  if (!a || a.sceneName !== b.sceneName || a.modeId !== b.modeId || a.selfSeatId !== b.selfSeatId ||
      !sameIds(a.handCardIds, b.handCardIds) || !sameIds(a.emptySeatIds, b.emptySeatIds) || a.seats.length !== b.seats.length) return false;
  for (let i = 0; i < a.seats.length; i++) {
    const left = a.seats[i], right = b.seats[i];
    if (left.seatId !== right.seatId || left.dead !== right.dead || left.handCount !== right.handCount ||
        !sameIds(left.knownHandCardIds, right.knownHandCardIds)) return false;
  }
  return true;
}

export function installCards(runtime) {
  const { window } = runtime, laya = window.Laya;
  let state = initialState(), sequence = 0, sessionId = 1, lastSnapshot, scene = null, settled = false;
  let lastHandSync = 0;
  const shownCaches = new Map();
  let metadataDeck = null, metadataReady = false, nextMetadataAttempt = 0;
  let disposed = false, updatePending = false, proxy = null, fed = null, offReplay = null;
  const subscriptions = [], definitions = new Map(), unresolved = new Map();
  const getMeta = id => {
    if (!definitions.has(id) && Date.now() >= (unresolved.get(id) || 0)) {
      let card;
      try { card = nativeCard(runtime.classes, id); } catch { /* Retry when the game card definitions finish loading. */ }
      if (card) definitions.set(id, { ...metadata({ getCardMeta: () => card }, id), firstSkillId: read(() => Number(card.FirstSkillId)) });
      else unresolved.set(id, Date.now() + 1500);
    }
    return definitions.get(id) ?? metadata(null, id);
  };
  const stableAttack = createStableAttack(getMeta);
  const getRemainingSlash = () => {
    if (!scene || disposed || settled || scene !== runtime.scene()) return null;
    return runtime.adapter.getRemainingSlash(scene, stableAttack);
  };
  const sourceContext = {
    window, game: {
      getSeatUIs: () => scene?.seatContainer?.seatUIs,
      getClass: name => runtime.classes[name],
      getConfigData: name => runtime.adapter.getConfigData(name),
    },
    settings: { get: key => runtime.enabled(key === 'reveals' ? 'knownHands' : 'cardSources') },
    ui: {},
  };
  const source = createSourceReader(sourceContext, { 顺手牵羊: '顺手', 过河拆桥: '过拆' });
  const tags = createSourceTags(sourceContext, null, source);
  const presentation = createCardPresentation(runtime, getMeta, () => state, readCount, source, getRemainingSlash);
  const handSort = createHandSort(runtime);
  const nativeTheme = createRemakeNativeTheme();
  const skillCounts = createSkillCounts({ window, game: { getScene: () => scene }, ui: {
    nativeTheme: { palette: { accent: '#ffe197', muted: '#ded4bc', bg: '#312315' }, watch: () => () => {} },
  } });
  const countdowns = createCountdowns({ window, ui: { nativeTheme } });

  function addEvent(type, payload) {
    stableAttack.observe(type, payload);
    state = reduceLive(state, { type, payload, seq: ++sequence, sessionId });
  }

  function reset() {
    stableAttack.reset();
    state = initialState();
    sessionId += 1;
    lastSnapshot = undefined;
    shownCaches.clear();
    definitions.clear();
    unresolved.clear();
    metadataDeck = null;
    metadataReady = false;
    nextMetadataAttempt = 0;
    skillCounts.clear();
    countdowns.clear();
    presentation.reset();
  }

  function consume(type, packet) {
    const currentScene = runtime.scene();
    if (isNativePokerTable(currentScene)) return;
    if (type === 'GsCStartGameRep') {
      reset(); settled = false;
    } else if (type === 'ClientLeavetableRep' || type === 'ClientLoginRep') {
      reset(); settled = true;
    } else {
      try {
        const payload = projectCardMessage(type, packet);
        if (payload.isSend) return;
        if (type === 'MsgGameOver') settled = true;
        if (type === 'MsgGamePlayCardNtf' || type === 'MsgReconnectGame') {
          settled = false;
          lastSnapshot = undefined;
          shownCaches.clear();
        }
        // A skill prompt can arrive in the same task as the opening deck,
        // before the presentation's scheduled snapshot has run.
        const selfSeatId = readSelfSeatId(battleScene(currentScene), runtime.game);
        if (Number.isInteger(selfSeatId) && selfSeatId >= 0 && selfSeatId < 255 && selfSeatId !== state.selfSeatId)
          addEvent('toolbox:snapshot', { selfSeatId });
        addEvent(type, payload);
      } catch {
        // If a projected packet cannot be read, stop carrying ordered pile guesses through that gap.
        addEvent('toolbox:gap', { reason: `重制版 ${type} 数据不完整` });
      }
    }
    schedule();
  }

  function syncPacketSource() {
    let next;
    try { next = runtime.classes.DailySignWindow?.prototype?.loginMgr?.proxy || runtime.fallbackServerProxy?.(); } catch { return; }
    if (next === proxy) return;
    subscriptions.splice(0).forEach(off => off());
    proxy = next;
    if (!proxy?.on) return;
    for (const type of NATIVE_MESSAGES) subscriptions.push(runtime.on(proxy, type, packet => consume(type, packet)));
  }

  function syncScene() {
    const next = battleScene(runtime.scene());
    if (next !== scene) {
      if (scene) { reset(); settled = false; }
      scene = next;
      lastSnapshot = undefined;
    }
    if (scene?.fed !== fed) {
      offReplay?.();
      fed = scene?.fed;
      offReplay = fed?.on ? runtime.on(fed, 'REPLAY_EVENT', () => { reset(); settled = false; schedule(); }) : null;
    }
  }

  function sync() {
    if (disposed) return;
    syncPacketSource();
    syncScene();
    if (scene && !settled) {
      const snapshot = makeSnapshot(scene, runtime.game);
      if (metadataDeck !== state.deckStartSeq) {
        metadataDeck = state.deckStartSeq;
        metadataReady = false;
        nextMetadataAttempt = 0;
      }
      if (!metadataReady && state.deckIds.length && Date.now() >= nextMetadataAttempt) {
        nextMetadataAttempt = Date.now() + 1500;
        const cardMeta = {};
        for (const id of state.deckIds) {
          const { suit, number, type } = getMeta(id);
          if (suit > 0 && number > 0) cardMeta[id] = { suit, number, type: Number(type) || 0 };
        }
        const loaded = Object.keys(cardMeta).length;
        metadataReady = loaded === state.deckIds.length;
        if (loaded > Object.keys(state.cardMeta).length) snapshot.cardMeta = cardMeta;
      }
      if (!sameSnapshot(lastSnapshot, snapshot) || snapshot.cardMeta || (lastHandSync !== sequence && exceedsPublicHand(state, snapshot))) {
        // Reconciliation replaces seat counts and visible lists. Compare raw native values next time.
        lastSnapshot = { ...snapshot, cardMeta: undefined, seats: snapshot.seats.map(row => ({ ...row })) };
        reconcilePublicHands(state, snapshot, shownCaches);
        addEvent('toolbox:snapshot', snapshot);
      }
      lastHandSync = sequence;
    }
    const active = scene && state.active && !settled ? scene : null;
    presentation.update(active);
    handSort.update(active);
    if (active) tags.update(active.SelfSeatUi, state);
    else tags.clear();
    skillCounts.update(active?.SelfSeatUi, state, Boolean(active && runtime.enabled('skillCounts')));
    const seats = active ? [...new Set([active.SelfSeatUi, ...(active.seatContainer?.seatUIs ?? [])].filter(Boolean))] : [];
    countdowns.update(seats, Boolean(active && runtime.enabled('countdown')));
  }

  // Reduce packets immediately, but sample native UI only once per frame.
  let frame;
  function schedule() {
    if (disposed || updatePending) return;
    updatePending = true;
    const flush = () => { frame = undefined; updatePending = false; sync(); };
    if (window.requestAnimationFrame) frame = window.requestAnimationFrame(flush);
    else window.queueMicrotask(flush);
  }

  runtime.on(runtime.dispatcher, 'EXECUTE_SWITCH_SCENE', schedule);
  if (laya.stage) runtime.on(laya.stage, laya.Event.RESIZE, schedule);
  runtime.onSettings(schedule);
  const timer = window.setInterval(() => {
    if (window.document?.hidden) { syncPacketSource(); syncScene(); }
    else if (!updatePending) sync();
  }, 180);
  runtime.cleanup(() => {
    disposed = true;
    if (frame != null) window.cancelAnimationFrame?.(frame);
    window.clearInterval(timer);
    subscriptions.splice(0).forEach(off => off());
    offReplay?.();
    presentation.reset();
    tags.dispose();
    handSort.dispose();
    skillCounts.dispose();
    countdowns.dispose();
  });
  sync();
  return { getRemainingSlash };
}
