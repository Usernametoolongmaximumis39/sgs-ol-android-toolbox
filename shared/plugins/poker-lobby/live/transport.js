// Android listens to the native server proxy. Keep the stable receive
// projections and gate the optional sender on a verified, active deal.
import { read } from '../../../shared/safe-read.js';
import { seatOrderUpdates } from '../seat-order.js';
import { cardFace, pokerMultiplier } from '../replay/model.js';
import { POKER_ZONE } from '../replay/remaining.js';
import { publicSkillPileName } from '../replay/skill-piles.js';
import { DUAN_LIANG, GU_HUO, PUBLIC_PLAY_RETURNS, TU_XI } from '../replay/skill-states.js';
import { createPokerSkillActions, GUAN_XING, skillPromptSeat } from './skill-actions.js';
import { createGuHuoTracker, isGuHuoBroadcast } from './gu-huo.js';

const { BOTTOM, HAND, PLAYED, OUTSIDE, DISCARD } = POKER_ZONE;
const GENERAL_PHASE = 101;
const BID_PHASE = 103;
const PLAY_PHASE = 202;
const MOVE_DISCARD = 3;
const MAX_CARDS = 54;
const REVEAL_MS = 1700;
// Request IDs are never registered as incoming game packets.
export const COMMAND = Object.freeze({
  play: 201002, preselectGeneral: 201007, selectGeneral: 201010, bid: 201015,
  pass: 201023, skillUse: 201027, skillChoice: 201031,
});
export const PROTOCOL = {
  start: 201000,
  turn: 201001,
  playReply: 201003,
  played: 201004,
  move: 201005,
  generalOptions: 201006,
  generalReply: 201011,
  generalResult: 201013,
  bidTurn: 201014,
  bidReply: 201016,
  bidResult: 201017,
  roles: 201019,
  multiplier: 201020,
  phase: 201021,
  over: 201022,
  passReply: 201024,
  zone: 201025,
  playerState: 201026,
  skillUseReply: 201028,
  skillUsed: 201029,
  skillPrompt: 201030,
  skillChoiceReply: 201032,
  rate: 201033,
  skillData: 201034,
  snapshot: 201035,
  roleUpdate: 201037,
  seatSync: 201038,
  settlement: 21228,
  settlementPb: 108023,
};

const values = (value, limit = MAX_CARDS) => Array.isArray(value) ? value.slice(0, limit) : [];
const integer = (value, fallback = 0) => Number.isSafeInteger(value) ? value : fallback;
const rate = value => Number.isSafeInteger(value) && value > 0 ? value : null;
const seatId = (value = 0) => Number.isInteger(value) && value >= 0 && value < 3 ? value : null;
const cardId = value => Number.isInteger(value) && value > 0 && value <= 0xffffffff;

function optionIndex(value) {
  if (!Number.isInteger(value?.low) || !Number.isInteger(value?.high)
      || (value.low | 0) !== value.low || (value.high | 0) !== value.high) return null;
  return { low: value.low, high: value.high, unsigned: value.unsigned === true };
}

function optionKey(value) {
  const index = optionIndex(value);
  return index && `${index.high}:${index.low}`;
}

function cardsFrom(value) {
  return values(value).map(raw => {
    const id = integer(raw?.card_id);
    const dynamicNumber = integer(raw?.num);
    const dynamicSuit = integer(raw?.suit);
    const wild = integer(raw?.wild_num);
    const wildSkill = integer(raw?.wild_spell_id);
    const virtual = raw?.is_virtual === true;
    const face = cardFace(id, dynamicSuit, dynamicNumber, wild, wildSkill, virtual);
    return { ...face, number: face.rank, dynamicNumber, dynamicSuit, ...(raw?.spell_area_id && { areaSkill: raw.spell_area_id }) };
  });
}

function visibleHandCards(value) {
  return values(value).flatMap(row => {
    const position = integer(row?.position_index, 0);
    const face = row?.card;
    if (position < 0 || position >= MAX_CARDS || !cardId(face?.card_id) || face.is_virtual === true) return [];
    return [{ ...cardsFrom([face])[0], position }];
  });
}

function location(value) {
  return value && { seat: seatId(value.seat_id), zone: integer(value.zone_type) };
}

function landlordSeat(value) {
  const row = values(value?.identities, 8).find(entry => entry.identity_type === 1);
  return row ? seatId(row.seat_id) : null;
}

function publicCount(data, cards) {
  return Math.max(0, integer(data.card_num) || cards.length);
}

function playSignature(cards) {
  return cards.map(card => card.id).sort((left, right) => left - right).join(',');
}

function putCard(card, wildRank) {
  return { card_id: card.id, spell_num: card.dynamicNumber, spell_suit: card.dynamicSuit,
    ...(wildRank !== undefined && { wild_num: wildRank }) };
}

// A single observer is bound to a single verified deal. Its owner performs
// session checks and drops the entire scope on reconnect, exit or a new deal.
export function createPokerObservation(scope, match, consume, { knowsHandCard, getSkill, sameTable, authorized, send }) {
  const { selfSeat, tableId } = match;
  const handlers = new Map();
  const receive = (id, handler) => handlers.set(id, handler);
  const now = () => Date.now();
  let ended = false;
  let prompt = null, pending = null;
  let countdown = null;
  let phase = null;
  let landlord = null;
  let observedTarget = null;
  const playerTrustees = new Map();
  const lastOptions = new Map();
  const replacedGeneralOptions = new Set();
  const visiblePlayed = new Map();
  const guHuo = createGuHuoTracker();
  const discarded = new Set();
  let hand = new Map();
  let expectedHandCount = null;

  const skillActions = createPokerSkillActions({
    send: sendSkill, publish: consume, getSkill, getLandlord: () => landlord,
    publicPlayedCard(id) {
      for (const play of visiblePlayed.values()) {
        if (!play.complete || play.hiddenCount || !play.remainingIds.has(id)) continue;
        const card = play.publicCards.find(c => c.id === id && !c.virtual);
        if (card) return card;
      }
    },
    getCurrentOption: () => prompt && now() < prompt.expiresAt ? { kind: prompt.kind, optionKey: prompt.key } : null,
    getSelfSeat: () => selfSeat, getHand: () => [...hand.values()], getSeats: () => match.seats,
  });

  function emit(type, data) {
    // Apply the verified reference before exporting this exact decision.
    if (type === 'turn') skillActions.setTurn(data);
    consume(type, data);
  }

  function updateTrustees(data) {
    for (const row of values(data?.state_list, 8)) {
      if (!row) continue;
      const seat = seatId(row.seat);
      if (seat === null || !match.seats?.some(player => player.id === seat)) continue;
      const enabled = row?.is_trust === true || row?.is_trust === 1;
      const changed = (playerTrustees.get(seat) ?? false) !== enabled;
      playerTrustees.set(seat, enabled);
      if (changed || seat === selfSeat) emit('trustee', { seat, enabled, changed, pending: false });
    }
  }

  function clearPrompt() {
    if (!prompt && !countdown && !pending) return;
    pending = prompt = null;
    countdown = null;
    skillActions.clearPrompt();
  }

  function receiveWithSkill(id, handler) {
    receive(id, (data, protocol) => {
      if (handler?.(data, protocol) !== false) skillActions.accept(id, data, protocol);
    });
  }

  function offer(kind, data, details = {}) {
    const seat = seatId(data.opt_seat);
    const index = optionIndex(data.opt_index);
    const seconds = Math.max(0, integer(data.opt_time));
    const backupSeconds = Math.max(0, integer(data.backup_time));
    const key = optionKey(index);
    if (kind === 'general' && replacedGeneralOptions.has(key)) return null;
    if (kind === 'general' && data.is_replace === true) {
      if (seat !== selfSeat || prompt?.kind !== kind || now() >= prompt.expiresAt) return null;
      if (key && key !== prompt.key) {
        replacedGeneralOptions.add(prompt.key);
        prompt.key = key;
        prompt.index = index;
        lastOptions.set(kind, key);
      }
      Object.assign(prompt, details);
      return { seat, seconds, backupSeconds, actionable: true, optionKey: prompt.key, replacement: true,
        awaitingConfirmation: pending?.request === COMMAND.selectGeneral };
    }
    if (key && lastOptions.get(kind) === key) return null;
    if (key) lastOptions.set(kind, key);
    clearPrompt();
    if (!ended && seat !== null && (seat !== selfSeat || index) && seconds + backupSeconds > 0) {
      const timeout = (seconds + backupSeconds) * 1000;
      const startsAt = now();
      countdown = { kind, seat, startsAt, regularUntil: startsAt + seconds * 1000, expiresAt: startsAt + timeout };
      if (seat !== selfSeat) return { seat, seconds, backupSeconds, actionable: false, optionKey: key };
      const offered = prompt = { kind, index, key, expiresAt: countdown.expiresAt, ...details };
      scope.timeout(() => {
        if (prompt !== offered) return;
        if (sameTable()) emit('prompt-expired', { optionKey: offered.key });
        clearPrompt();
      }, timeout);
    }
    return { seat, seconds, backupSeconds, actionable: Boolean(prompt), optionKey: key };
  }

  function acknowledge(request, data, protocol) {
    if (!pending || pending.request !== request) return false;
    const { action } = pending;
    const index = data.req_msg?.opt_index ?? data.opt_index;
    if (index != null && optionKey(pending.index) !== optionKey(index)) return false;
    if (action === 'general' && Array.isArray(data.req_msg?.general_ids)
        && !data.req_msg.general_ids.includes(pending.general)) return false;
    if (pending.spell != null && data.req_msg?.spell_id != null && data.req_msg.spell_id !== pending.spell) return false;
    const acknowledgedKey = optionKey(pending.index);
    const code = integer(data.result_id) || integer(protocol.errCode);
    if (code && pending.spell === GUAN_XING) observedTarget = null;
    const keepPlay = pending.kind === 'play' && (action === 'skill' || action === 'skill-choice');
    pending = null;
    if (!code && !keepPlay) {
      if (action === 'skill-choice') clearPrompt();
      else prompt = countdown = null;
    }
    emit('ack', { action, optionKey: acknowledgedKey, accepted: code === 0, code,
      message: typeof data.error_msg === 'string' ? data.error_msg : '' });
    return true;
  }

  const hasCompleteHand = () => hand.size > 0 && hand.size === expectedHandCount;
  function canDispatch(kind) {
    return !scope.closed && !ended && !pending && !playerTrustees.get(selfSeat)
      && prompt?.kind === kind && prompt.expiresAt - now() > 500
      && sameTable() && authorized?.(kind, prompt.key) === true && typeof send === 'function';
  }

  function dispatch(action, kind, id, payload, observedSeat = null) {
    if (!canDispatch(kind)) return false;
    const message = payload(prompt);
    if (!message) return false;
    pending = { action, kind, request: id, index: prompt.index, ...(action === 'general' && { general: message.general_ids[0] }),
      ...(id === COMMAND.skillUse && { spell: message.spell_id }) };
    if (observedSeat !== null) observedTarget = observedSeat;
    if (send(id, message)) return true;
    if (observedSeat !== null) observedTarget = null;
    pending = null;
    return false;
  }

  function sendSkill(id, body, action) {
    if (!body || typeof body !== 'object') return false;
    if (id === COMMAND.skillUse && cardId(body.spell_id)) {
      if (action === 'skill') return dispatch(action, 'play', id, ({ index }) => ({ ...body, opt_index: index }));
      if (action === 'skill-choice' && (prompt?.kind === 'play' || prompt?.kind === 'skill')) {
        const target = body.spell_id === GUAN_XING ? observationTarget(body.targets) : null;
        return dispatch(action, prompt.kind, id, ({ index }) => ({ ...body, opt_index: index }), target);
      }
    }
    if (action === 'skill-choice' && (id === COMMAND.skillChoice || id === COMMAND.pass)) {
      return dispatch(action, 'skill', id, ({ index }) => ({ ...body, opt_index: index }));
    }
    return false;
  }

  function observationTarget(targets) {
    return targets?.length === 1 && targets[0] !== selfSeat && match.seats?.some(seat => seat.id === targets[0])
      ? targets[0] : null;
  }

  receive(PROTOCOL.start, data => {
    if (ended) return;
    hand.clear();
    visiblePlayed.clear();
    guHuo.reset();
    discarded.clear();
    expectedHandCount = 0;
    phase = null;
    landlord = null;
    observedTarget = null;
    playerTrustees.clear();
    lastOptions.clear();
    replacedGeneralOptions.clear();
    skillActions.reset();
    emit('start', { baseScore: integer(data.base_score, null), multiplier: rate(data.base_multiplier) });
  });
  receive(PROTOCOL.multiplier, data => {
    if (ended) return;
    emit('multiplier', { score: integer(data.base_score, null), rate: rate(pokerMultiplier(integer(data.current_multiplier))),
      reason: integer(data.change_reason) });
  });
  receive(PROTOCOL.rate, data => {
    if (!ended && rate(data.rate) !== null) emit('base-rate', { rate: data.rate });
  });

  // A vote can reveal the current target without renewing its deadline.
  function refreshCoveredTurn() {
    const slot = prompt?.covered;
    if (!slot || ended || now() >= prompt.expiresAt) return;
    const { turn, seat, signature, type, score, count } = slot;
    const play = visiblePlayed.get(seat);
    const proof = guHuo.target(seat, play, signature, type, score);
    if (slot.ready === Boolean(proof)) return;
    slot.ready = Boolean(proof);
    const reference = proof?.guHuo === 'carried' ? { seat, type, score, size: count, guHuo: 'carried' } : proof || undefined;
    const challenge = proof ? null : { seat, count, cards: [], cardType: type, ...(play?.guHuo && { guHuo: true }) };
    emit('turn', { ...turn, canPass: true, challenge, reference });
  }
  receive(PROTOCOL.turn, data => {
    if (ended) return false;
    const predecessorCards = cardsFrom(data.predecessor_cards);
    const canPass = predecessorCards.length > 0;
    const turn = offer('play', data, { canPass });
    if (!turn) return false;
    observedTarget = null;
    if (!canPass) {
      visiblePlayed.clear();
      guHuo.reset();
    }
    const predecessorSeat = seatId(data.predecessor_seat_id);
    let challenge = null;
    let reference;
    const type = integer(data.predecessor_typ);
    const score = integer(data.predecessor_score);
    const previous = visiblePlayed.get(predecessorSeat);
    const signature = playSignature(predecessorCards);
    guHuo.turn(turn.seat, previous, signature, type, score);
    if (!canPass && !type && !score && !data.predecessor_seat_id) reference = null;
    if (turn.actionable && canPass && predecessorSeat !== null) {
      if (previous?.hiddenCount || previous?.guHuo) {
        prompt.covered = { turn, seat: predecessorSeat, signature, type, score, count: predecessorCards.length };
        refreshCoveredTurn();
        return false;
      }
      const matches = previous?.signature === signature;
      // Use only faces from a public play, even if a prompt contains raw
      // concealed ids. An absent reference means insufficient information.
      const recovered = previous?.publicReturn && previous.type === type && previous.score === score;
      if (matches && (previous.complete || recovered) && previous.publicCards?.length === predecessorCards.length
        && type > 0 && score > 0 && (!previous.type || type === previous.type)
        && (!previous.score || score === previous.score)) {
        reference = { seat: predecessorSeat, type, score, cards: previous.publicCards };
      }
      if (!reference && (!matches || !previous.complete)) {
        // Compare with cards already disclosed to this perspective. A new prompt
        // can identify a predecessor after its cards leave the table or while it is concealed.
        challenge = { seat: predecessorSeat, count: predecessorCards.length, cards: matches ? previous.publicCards : [],
          cardType: integer(data.predecessor_typ) };
      }
    }
    emit('turn', { ...turn, canPass, challenge, reference });

    return false;
  });
  receive(PROTOCOL.phase, data => {
    const next = integer(data.phase);
    const seat = seatId(data.cur_seat_id);
    const valid = (countdown?.kind === 'general' && next === GENERAL_PHASE) || (countdown?.kind === 'bid' && next === BID_PHASE)
      || (countdown?.kind === 'play' && next === PLAY_PHASE && seat === countdown.seat)
      || (countdown?.kind === 'skill' && (phase === null || phase === next));
    phase = next;
    if (phase === 201 || phase === 280) guHuo.reset();
    if (!valid) clearPrompt();
    emit('phase', { seat, phase });
  });
  receiveWithSkill(PROTOCOL.move, data => {
    const from = location(data.from_zone_info);
    const to = location(data.to_zone_info);
    const fromSelf = from?.seat === selfSeat && from.zone === HAND;
    const toSelf = to?.seat === selfSeat && to.zone === HAND;
    const opponentHand = [from, to].some(place => place?.zone === HAND && place.seat !== selfSeat);
    const skill = integer(data.spell_id);
    const playReturn = from?.zone === PLAYED && to?.zone === HAND;
    const publicPlayReturn = playReturn && PUBLIC_PLAY_RETURNS.has(skill);
    const bluffReturn = playReturn && skill === GU_HUO && from.seat === to.seat;
    const discardReturn = from?.zone === DISCARD && to?.zone === HAND && skill === DUAN_LIANG;
    const toVisible = to?.zone === HAND ? visibleHandCards(data.to_visible_hand_cards) : [];
    const sentCards = cardsFrom(data.card_ids);
    const cards = publicPlayReturn && toVisible.length && !sentCards.some(card => cardId(card.id)) ? toVisible.slice() : sentCards;
    const count = publicCount(data, cards);
    const known = cards.filter(card => cardId(card.id) && !card.virtual);
    const realCount = to?.zone === PLAYED ? Math.max(0, count - cards.filter(card => card.virtual).length) : count;
    const played = from?.zone === PLAYED ? visiblePlayed.get(from.seat) : null;
    const publicGains = publicPlayReturn ? known
      : bluffReturn ? known.filter(card => played?.unveiledIds?.has(card.id))
      : discardReturn ? known.filter(card => discarded.has(card.id)) : [];
    let removedPlayedIds;
    if (from?.zone === PLAYED) {
      // Disclose only cards already visible in this perspective, even if the
      // move packet includes private cards entering an opposing hand.
      const visible = played?.remainingIds;
      removedPlayedIds = [...new Set(cards.map(card => card.id).filter(id => visible?.has(id)))];
      for (const id of removedPlayedIds) visible.delete(id);
      if (removedPlayedIds.length < count) visible?.clear();
      if (played?.unveiledIds) {
        for (const card of known) played.unveiledIds.delete(card.id);
        if (new Set(known.map(card => card.id)).size < count) played.unveiledIds.clear();
      }
      if (played && count > 0) {
        // A public return (e.g. 遗计) empties the desk but need not end
        // the trick. Only an unbroken chain of verified public moves can
        // keep the original 201004 as the reference. Never use prompt faces.
        const verifiedReturn = publicPlayReturn && match.seats.some(s => s.id === to.seat) &&
          known.length === count && cards.length === count && removedPlayedIds.length === count;
        played.publicReturn = !!((played.complete || played.publicReturn) && verifiedReturn &&
          !played.hiddenCount && played.publicCards?.length);
        played.complete = false;
        if (played.hiddenCount || played.guHuo) {
          guHuo.remove(played, count, verifiedReturn);
          played.hiddenCount = Math.max(0, played.hiddenCount - count);
          refreshCoveredTurn();
        }
      }
    }
    if (fromSelf) {
      if (known.length === realCount) {
        for (const card of known) hand.delete(card.id);
      } else hand.clear();
      if (expectedHandCount !== null) expectedHandCount = Math.max(0, expectedHandCount - realCount);
    }
    if (toSelf) {
      for (const card of known) hand.set(card.id, card);
      if (expectedHandCount !== null) expectedHandCount += count;
    }
    const publicDiscard = from?.zone === HAND && to?.zone === DISCARD && data.move_type === MOVE_DISCARD;
    const publicBottom = from?.zone === BOTTOM && landlord !== null;
    const sweep = from?.zone === PLAYED && to?.zone === DISCARD;
    // 破军 and 权计 are public even when moving cards to or from a private hand.
    // Keep the disclosed return IDs so only the outgoing pile cards are removed.
    const inPublicPile = card => publicSkillPileName(card.areaSkill || skill);
    const publicPileMove = (from?.zone === OUTSIDE || to?.zone === OUTSIDE) && cards.some(inPublicPile);
    const shown = sweep ? cards.filter(card => removedPlayedIds.includes(card.id))
      : publicPlayReturn ? publicGains
      : !opponentHand || fromSelf || toSelf || publicDiscard || publicBottom ? cards
      : bluffReturn ? publicGains
      : from?.zone === DISCARD ? cards.filter(card => discarded.has(card.id))
      : publicPileMove ? cards.map(card => inPublicPile(card) ? card : { id: 0, areaSkill: card.areaSkill }) : [];
    if (from?.zone === DISCARD) {
      if (known.length < count) discarded.clear();
      else for (const card of known) discarded.delete(card.id);
    }
    if (to?.zone === DISCARD) {
      for (const card of shown.filter(card => cardId(card.id) && !card.virtual)) {
        if (discarded.size >= 108) discarded.delete(discarded.values().next().value);
        discarded.add(card.id);
      }
    }
    const fromVisible = from?.zone === HAND ? visibleHandCards(data.from_visible_hand_cards) : [];
    // Keep authoritative positions when the same face was also sent explicitly.
    const explicitIds = new Set(toVisible.map(card => card.id));
    toVisible.push(...publicGains.filter(card => !explicitIds.has(card.id)));
    const removedVisibleIds = new Set(fromVisible.map(card => card.id));
    let confirmedDepartures = false;
    if (knowsHandCard && from?.zone === HAND && (to?.zone !== HAND || from.seat !== to.seat)) {
      // Private move faces may retire an already-known card. Never disclose
      // a new face, or its destination, merely because it is in this packet.
      for (const card of known) if (knowsHandCard(from.seat, card.id)) removedVisibleIds.add(card.id);
      confirmedDepartures = new Set(known.map(card => card.id)).size === realCount;
    }
    emit('move', { from, to, count, cards: shown, realCount, skill,
      ...(removedPlayedIds && { removedPlayedIds }),
      ...(removedVisibleIds.size && { removedVisibleIds: [...removedVisibleIds] }),
      ...(confirmedDepartures && { confirmedDepartures }),
      ...(toVisible.length && { toVisible, ...((publicPlayReturn || bluffReturn || discardReturn) && { visibleSkill: skill }) }) });
  });
  function projectPile(data) {
    const place = location(data.from_zone_info);
    if (place?.seat === null || place?.zone !== OUTSIDE || data.is_all !== true) return;
    const faces = cardsFrom(data.card_ids);
    const skill = integer(data.spell_id);
    const cards = place.seat !== selfSeat ? faces.map(card =>
      publicSkillPileName(card.areaSkill || skill) ? card : { id: 0, areaSkill: card.areaSkill }) : faces;
    emit('skill-pile', { seat: place.seat, skill, cards, count: publicCount(data, cards) });
  }

  function exposedBottom(data) {
    if (landlord === null) return [];
    return cardsFrom(data?.card_ids).filter(card => cardId(card.id) && !card.virtual).slice(0, 3);
  }

  receiveWithSkill(PROTOCOL.zone, data => {
    const place = location(data.from_zone_info);
    if (place?.zone === BOTTOM) {
      const cards = exposedBottom(data);
      if (cards.length) emit('bottom', { cards });
      return;
    }
    if (place?.zone === PLAYED && data.is_all === true && data.opt_seat_id === 255) {
      // A challenged 蛊惑 is turned face up with a broadcast of the whole play.
      // Remember these IDs only for this play, not from private move or prompt data.
      const play = visiblePlayed.get(place.seat);
      if (play?.hiddenCount > 0) {
        const cards = cardsFrom(data.card_ids);
        guHuo.reveal(place.seat, cards, data);
        refreshCoveredTurn();
        const ids = new Set(cards.filter(card => cardId(card.id) && !card.virtual).map(card => card.id));
        if (ids.size === cards.length && ids.size === play.hiddenCount && publicCount(data, cards) === ids.size) play.unveiledIds = ids;
      }
    }
    if (place?.zone === OUTSIDE) projectPile(data);
    if (place?.zone !== HAND || place.seat === null) return;
    const visible = visibleHandCards(data.visible_hand_cards);
    const count = publicCount(data, values(data.card_ids));
    if (visible.length || data.is_all === true && (!count || Array.isArray(data.visible_hand_cards))) {
      emit('visible-hand', { seat: place.seat, cards: visible, full: data.is_all === true, skill: integer(data.spell_id) });
    }
    if (place.seat !== selfSeat) return;
    const cards = cardsFrom(data.card_ids).filter(card => card.id && !card.virtual);
    if (data.is_all === true) {
      hand = new Map(cards.map(card => [card.id, card]));
      expectedHandCount = publicCount(data, cards);
    } else if (data.spell_id) {
      for (const card of cards) if (hand.has(card.id)) hand.set(card.id, card);
    } else return;
    emit('hand', { cards: [...hand.values()], count: expectedHandCount,
      ...(data.is_all === true && { complete: cards.length === hand.size && hand.size === expectedHandCount }) });
  });
  receive(PROTOCOL.played, data => {
    const seat = seatId(data.seat_id);
    if (seat === null) return;
    clearPrompt();
    const cards = cardsFrom(data.cards);
    const hidden = data.hide_put === true;
    const shown = hidden && seat !== selfSeat ? [] : cards;
    const count = publicCount(data, cards);
    const complete = shown.length > 0 && shown.length === count && shown.every(card => cardId(card.id) || card.virtual);
    visiblePlayed.set(seat, { publicCards: hidden ? [] : shown, complete, signature: complete ? playSignature(shown) : null,
      type: integer(data.put_typ), score: integer(data.put_score),
      remainingIds: new Set(shown.map(card => card.id).filter(cardId)), ...(hidden && { hiddenCount: count }) });
    guHuo.played(seat, visiblePlayed.get(seat), count);
    emit('played', { seat, cards: shown, count,
      cardType: integer(data.put_typ), score: integer(data.put_score), hidden });
  });

  function finishPrompt(request, kind, data, protocol) {
    if (pending) return acknowledge(request, data, protocol);
    const key = optionKey(data.req_msg?.opt_index ?? data.opt_index);
    if (!key || key !== prompt?.key || kind !== prompt.kind || data.result_id || protocol.errCode) return false;
    clearPrompt();
    emit('action-closed', {});
    return true;
  }
  receive(PROTOCOL.playReply, (data, protocol) => finishPrompt(COMMAND.play, 'play', data, protocol));
  receiveWithSkill(PROTOCOL.passReply, (data, protocol) => finishPrompt(COMMAND.pass, 'play', data, protocol));
  receive(PROTOCOL.generalReply, (data, protocol) => finishPrompt(COMMAND.selectGeneral, 'general', data, protocol));
  receive(PROTOCOL.bidReply, (data, protocol) => finishPrompt(COMMAND.bid, 'bid', data, protocol));
  receiveWithSkill(PROTOCOL.skillUseReply, (data, protocol) => finishPrompt(COMMAND.skillUse, 'skill', data, protocol));

  receive(PROTOCOL.generalOptions, data => {
    if (ended || seatId(data.opt_seat) !== selfSeat) return;
    const ids = values(data.general_ids, 32);
    const details = new Map(values(data.generals, 32).map(general => [general?.id, general]));
    const candidates = [...new Set((ids.length ? ids : [...details.keys()]).filter(cardId))];
    if (!candidates.length) return;
    const replaceable = new Set(candidates.filter(id => !(details.get(id)?.replaceTimes >= 1)));
    const offered = offer('general', data, { candidates, replaceable });
    if (offered) emit('general-options', { ...offered,
      candidates: candidates.map(id => {
        const skills = details.get(id)?.skills;
        return { id, ...(!replaceable.has(id) && { canSwap: false }),
          ...(Array.isArray(skills) && { skills: values(skills, 32).filter(cardId) }) };
      }) });
  });
  function projectGenerals(data) {
    for (const row of values(data?.notify_generals, 8)) {
      const seat = seatId(row?.seat_id);
      const general = row?.generals?.[0];
      if (seat === null || !cardId(general?.id)) continue;
      if (seat === selfSeat && prompt?.kind === 'general') clearPrompt();

      emit('general', { seat, general: general.id, skills: values(general.skills, 32).filter(cardId) });
    }
  }
  receiveWithSkill(PROTOCOL.generalResult, data => projectGenerals(data));
  receive(PROTOCOL.bidTurn, data => {
    if (ended) return;
    const offered = offer('bid', data);
    if (offered) emit('bid-turn', { ...offered, grab: integer(data.grab_times) > 0 });
  });
  receive(PROTOCOL.bidResult, data => {
    const seat = seatId(data.seat_id);
    if (seat === null) return;
    if (countdown?.kind === 'bid' && countdown.seat === seat) clearPrompt();
    emit('bid', { seat, bid: integer(data.grab) > 0, grabTimes: integer(data.grab_times) });
  });
  receive(PROTOCOL.roles, data => {
    const seat = landlordSeat(data);
    if (seat !== null) {
      landlord = seat;
      if (countdown?.kind === 'bid') clearPrompt();
      emit('landlord', { seat });
    }
  });
  receiveWithSkill(PROTOCOL.skillPrompt, data => {
    if (ended) return false;
    if (data.opt_type === 6 && values(data.data_cards).length) {
      const key = optionKey(data.opt_index);
      if (key && lastOptions.get('skill') === key) return false;
      if (key) lastOptions.set('skill', key);
      lastOptions.delete('play');
      clearPrompt();
      emit('action-closed', {});
      const seat = seatId(data.opt_seat);
      if (data.spell_id !== TU_XI || seat === null) return false;
      // The native show-card notice draws these faces on the table for all recipients.
      const cards = cardsFrom(data.data_cards).map((card, index) =>
        cardId(card.id) ? card : { id: -index - 1, hidden: true });
      const reveal = { seat, cards };
      emit('reveal', reveal);
      scope.timeout(() => { if (sameTable()) emit('reveal-ended', reveal); }, REVEAL_MS);
      return false;
    }
    const offered = offer('skill', { ...data, opt_seat: skillPromptSeat(data, selfSeat) });
    if (!offered) return false;
    lastOptions.delete('play');
    emit('action-closed', {});

    if (observedTarget !== null && offered.actionable && data.opt_type === 2 && data.spell_id === GUAN_XING
        && read(() => getSkill(GUAN_XING).WatchCardWindowHideCardColorAndNumber) === false) {
      const cards = cardsFrom(data.data_cards).filter(card => cardId(card.id) && !card.virtual);
      if (cards.length) emit('visible-hand', { seat: observedTarget, cards, skill: GUAN_XING, remembered: true });
      observedTarget = null;
    }
  });
  receiveWithSkill(PROTOCOL.skillUsed, data => {
    const seat = seatId(data.seat);
    // is_use is absent on many confirmed triggered and locked skills. The
    // native client plays the voice from the activation broadcast itself.
    if (!ended && seat !== null && match.seats?.some(player => player.id === seat) && cardId(data.spell_id)) {
      if (data.spell_id === GU_HUO && data.is_use !== false) guHuo.use(seat);
      const targets = values(data.targets, 8).filter(id => Number.isInteger(id) && seatId(id) !== null);
      if (seat === selfSeat && data.spell_id === GUAN_XING && data.is_use !== false) {
        observedTarget = observationTarget(targets) ?? observedTarget;
      }
      emit('skill-used', { seat, skill: data.spell_id, effect: integer(data.spell_effect), targets });
    }
    if (pending?.request === COMMAND.skillUse && pending.spell === data.spell_id
        && seat === selfSeat && data.is_use === true) {
      acknowledge(COMMAND.skillUse, {}, {});
    }
  });
  receiveWithSkill(PROTOCOL.skillChoiceReply, (data, protocol) => {
    if (!isGuHuoBroadcast(data, protocol.errCode)) return finishPrompt(COMMAND.skillChoice, 'skill', data, protocol);
    const open = guHuo.notice(data.options);
    if (open) {
      const play = visiblePlayed.get(open.seat);
      if (play?.guHuo && play.hiddenCount === open.cards.length) {
        play.remainingIds = new Set(open.cards.map(c => c.id));
        emit('play-revealed', open);
      }
    }
    refreshCoveredTurn();
    return false;
  });
  receiveWithSkill(PROTOCOL.skillData);
  receiveWithSkill(PROTOCOL.roleUpdate);
  receive(PROTOCOL.playerState, updateTrustees);
  receive(PROTOCOL.seatSync, data => {
    if (ended) return;
    const rows = values(data.infos, 8).filter(row => row && typeof row === 'object' && !Array.isArray(row));
    const updates = seatOrderUpdates(rows.map(row => ({
      seat: row.seat === undefined ? 0 : row.seat,
      showSeat: row.show_seat === undefined ? 0 : row.show_seat,
    })), match.seats || []);
    if (!updates.length) return;
    const order = { updates, skill: integer(data.spell_id), seat: seatId(data.spell_seat), targets: values(data.spell_targets, 8) };

    emit('seat-order', order);
  });

  receive(PROTOCOL.over, () => {
    if (ended) return;
    ended = true;
    clearPrompt();
    skillActions.reset();
    emit('end', {});
  });
  function settle(data, protocol) {
    // Classic can dispatch the protobuf as either raw data or the native
    // MsgGameOver conversion. Both represent the authoritative result.
    const model = protocol.GameModel ?? data?.gamemodel;
    const mode = protocol.ModeType ?? data?.label_model;
    const section = protocol.GoupID ?? data?.section;
    const table = protocol.TableID ?? data?.table_id;
    if (model !== 47 || mode && mode !== 175 || section && section !== 2 || table && Number(table) !== tableId) return;
    const legacy = !Array.isArray(data?.game_results);
    const own = values(legacy ? protocol.Players : data?.game_results, 8).find(row =>
      row && seatId(legacy ? row.SeatID : row.seat_id) === selfSeat);
    if (!own) return;
    const result = integer(legacy ? own.Result : own.result ?? 0, null);
    if (result === null) return;
    const beans = integer(legacy ? own.Param1 : own.param1, null);
    ended = true;
    clearPrompt();
    skillActions.reset();
    const player = { seat: selfSeat, result, beans, role: integer(legacy ? own.Figure : own.figure, null) };

    // No roster, nickname or raw protocol may escape via a settlement.
    const game = data?.game_id ?? data?.gameId ?? protocol.GameId ?? protocol.GameID ?? protocol.game_id;
    const id = Number.isInteger(game?.low) && Number.isInteger(game?.high)
      ? { low: game.low, high: game.high }
      : ['string', 'number', 'bigint'].includes(typeof game) ? game : undefined;
    emit('end', { settled: true, player, settlement: { raw: { game_id: id }, beans } });
  }
  receive(PROTOCOL.settlement, settle);
  receive(PROTOCOL.settlementPb, settle);

  return {
    accept(id, data, protocol) {
      if (!scope.closed && (!ended || id === PROTOCOL.settlement || id === PROTOCOL.settlementPb)) {
        handlers.get(id)?.(data, protocol);
      }
    },
    remainingMs: key => !prompt || scope.closed || key != null && key !== prompt.key ? 0 : Math.max(0, prompt.expiresAt - now()),
    canAutomate(kind, key) {
      return Boolean(key && key === prompt?.key && canDispatch(kind) && (kind !== 'play' || hasCompleteHand()));
    },
    play(ids, wildRanks = new Map()) {
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_CARDS || ids.length !== new Set(ids).size) return false;
      return dispatch('play', 'play', COMMAND.play, ({ index }) => {
        if (expectedHandCount !== null && hand.size !== expectedHandCount) return null;
        const selected = ids.map(id => hand.get(id));
        if (selected.some(card => !card) || !(wildRanks instanceof Map)) return null;
        const wildCards = selected.filter(card => card.wildSkill || card.wild);
        if ([...wildRanks.keys()].some(id => !wildCards.some(card => card.id === id))) return null;
        const allWild = wildCards.length === selected.length;
        const assignments = new Map();
        for (const card of wildCards) {
          const rank = wildRanks.get(card.id);
          if (allWild && (rank === undefined || rank === card.baseRank || rank === card.number)) continue;
          if (allWild || !Number.isInteger(rank) || rank < 3 || rank > 15) return null;
          assignments.set(card.id, rank);
        }
        return { opt_index: index, putCards: selected.map(card => putCard(card, assignments.get(card.id))) };
      });
    },
    pass() {
      return dispatch('pass', 'play', COMMAND.pass, ({ index, canPass }) => canPass ? { opt_index: index } : null);
    },
    preselectGeneral(id) {
      return canDispatch('general') && prompt.candidates.includes(id) && send(COMMAND.preselectGeneral, { general_ids: [id] });
    },
    selectGeneral(id) {
      return dispatch('general', 'general', COMMAND.selectGeneral, ({ candidates }) => candidates.includes(id) ? { general_ids: [id] } : null);
    },
    bid(value) {
      if (typeof value !== 'boolean') return false;
      return dispatch('bid', 'bid', COMMAND.bid, ({ index }) => ({ opt_index: index, grab: value ? 1 : 0 }));
    },
    previewSkill: id => canDispatch('play') && hasCompleteHand() ? skillActions.previewSkill(id) : null,
    activateSkill: id => skillActions.activateSkill(id),
    submitSkillChoice: choice => skillActions.submitSkillChoice(choice),
  };
}
