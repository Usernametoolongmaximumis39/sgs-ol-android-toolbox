import { nativeSeat, nativeSeatId, nativeSeatOccupied } from '@toolbox/src/core/seat.js';
import { createStableAttack } from '@toolbox/src/core/stable-attack.js';
import { read } from '@toolbox/src/shared/safe-read.js';
import { CARD_JOURNAL_EVENTS, cardIds, initialState, metadata, reduce } from '@toolbox/src/plugins/cards/model.js';
import { createSkillCounts } from '@toolbox/src/plugins/cards/skill-counts.js';
import { isNativePokerTable } from '@toolbox/src/shared/poker-table-mode.js';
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

export function installCards(runtime) {
  const { window } = runtime, laya = window.Laya;
  let state = initialState(), sequence = 0, sessionId = 1, snapshotKey = '', scene = null, settled = false;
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
  const skillCounts = createSkillCounts({ window, game: { getScene: () => scene }, ui: {
    nativeTheme: { palette: { accent: '#ffe197', muted: '#ded4bc', bg: '#312315' }, watch: () => () => {} },
  } });

  function addEvent(type, payload) {
    stableAttack.observe(type, payload);
    state = reduce(state, { type, payload, seq: ++sequence, sessionId });
  }

  function reset() {
    stableAttack.reset();
    state = initialState();
    sessionId += 1;
    snapshotKey = '';
    shownCaches.clear();
    definitions.clear();
    unresolved.clear();
    metadataDeck = null;
    metadataReady = false;
    nextMetadataAttempt = 0;
    skillCounts.clear();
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
          snapshotKey = '';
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
      snapshotKey = '';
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
      const snapshot = makeSnapshot(scene, runtime.game), key = JSON.stringify(snapshot);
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
        metadataReady = Object.keys(cardMeta).length === state.deckIds.length;
        if (Object.keys(cardMeta).length > Object.keys(state.cardMeta).length) snapshot.cardMeta = cardMeta;
      }
      if (key !== snapshotKey || snapshot.cardMeta || (lastHandSync !== sequence && exceedsPublicHand(state, snapshot))) {
        snapshotKey = key;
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
  }

  function schedule() {
    if (disposed || updatePending) return;
    updatePending = true;
    window.queueMicrotask(() => { updatePending = false; sync(); });
  }

  runtime.on(runtime.dispatcher, 'EXECUTE_SWITCH_SCENE', schedule);
  if (laya.stage) runtime.on(laya.stage, laya.Event.RESIZE, schedule);
  runtime.onSettings(schedule);
  const timer = window.setInterval(sync, 180);
  runtime.cleanup(() => {
    disposed = true;
    window.clearInterval(timer);
    subscriptions.splice(0).forEach(off => off());
    offReplay?.();
    presentation.reset();
    tags.dispose();
    handSort.dispose();
    skillCounts.dispose();
  });
  sync();
  return { getRemainingSlash };
}
