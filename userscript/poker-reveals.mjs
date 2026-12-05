import { nativeSeat, nativeSeatId } from '@toolbox/src/core/seat.js';
import { cardFace, comparePokerCardsByRank } from '@toolbox/src/plugins/poker-lobby/replay/model.js';
import { POKER_ZONE } from '@toolbox/src/plugins/poker-lobby/replay/remaining.js';
import { publicSkillPileName } from '@toolbox/src/plugins/poker-lobby/replay/skill-piles.js';
import { GU_HUO, PUBLIC_PLAY_RETURNS, TU_XI } from '@toolbox/src/plugins/poker-lobby/replay/skill-states.js';
import { withVisualValues } from '@toolbox/src/plugins/skins/local-presentation.js';

const { BOTTOM, HAND, OUTSIDE, DISCARD, PLAYED } = POKER_ZONE;
const GUAN_XING = 3, LUAN_CHAO = 49;
const start = 'decodeMsgGameStart', snapshot = 'decodeMsgGameSnap', over = 'decodeMsgGameOverNtf';
const move = 'decodeMsgBroadcastMoveCard', play = 'decodeMsgBroadcastPlayCardShow', zone = 'decodeMsgBroadcastCardZoneType';
const roles = 'decodeMsgIdentitySyncResponse', skillUsed = 'decodeSSyncUseSkill', skillPrompt = 'decodeSNoticeOp';
const turn = 'decodeMsgRequestPlayCardNotify';
export const pokerRevealPackets = [roles, skillUsed, skillPrompt, turn];

const list = value => Array.isArray(value) ? value : [];
const seatId = (value = 0) => Number.isInteger(value) && value >= 0 && value < 8 ? value : null;
const faceUp = card => Number.isSafeInteger(card?.card_id) && card.card_id > 0 && !card.is_virtual;
const known = value => list(value).filter(faceUp);
const exposed = value => known(list(value).map(row => row?.card));

export function createPokerReveals() {
  const hands = new Map(), discards = new Set(), unveiled = new Map(), concealed = new Map();
  let landlord, bottom, stopped, observed;

  function reset(ended = false) {
    hands.clear();
    discards.clear();
    unveiled.clear();
    concealed.clear();
    landlord = observed = null;
    bottom = [];
    stopped = ended;
  }
  reset();

  function show(seat, cards, { remembered = false, full = false, skill = 0 } = {}) {
    if (seat === null || !cards.length && !full) return;
    const current = hands.get(seat) ?? new Map();
    // Match the classic client's partial refresh rule, including full empty
    // refreshes which clear official reveals but retain definite observations.
    if (full && !cards.length) {
      for (const [id, entry] of current) if (!entry.remembered) current.delete(id);
    }
    for (const card of cards) {
      const entry = current.get(card.card_id);
      if (entry?.skill === LUAN_CHAO && skill !== LUAN_CHAO) continue;
      current.set(card.card_id, { card, skill, remembered: remembered && (!entry || entry.remembered) });
    }
    hands.set(seat, current);
  }

  function remove(seat, ids, uncertain) {
    const current = hands.get(seat);
    if (!current) return;
    for (const [id, entry] of current) if (ids.has(id) || uncertain && entry.remembered) current.delete(id);
  }

  function revealZone(packet) {
    const where = packet.from_zone_info;
    const id = seatId(where?.seat_id);
    if (where?.zone_type === HAND) {
      const cards = exposed(packet.visible_hand_cards);
      const full = packet.is_all === true && (!(packet.card_num || list(packet.card_ids).length)
        || Array.isArray(packet.visible_hand_cards));
      show(id, cards, { full, skill: packet.spell_id });
    }
    if (where?.zone_type === BOTTOM && landlord !== null) {
      const cards = new Map([...bottom, ...known(packet.card_ids)].map(card => [card.card_id, card]));
      bottom = [...cards.values()].slice(0, 3);
    }
    if (where?.zone_type === PLAYED && concealed.has(id) && packet.is_all === true && packet.opt_seat_id === 255) {
      const cards = known(packet.card_ids);
      const ids = new Set(cards.map(card => card.card_id));
      if (ids.size === concealed.get(id) && ids.size === (packet.card_num || cards.length)) unveiled.set(id, ids);
    }
  }

  function relocate(packet, own) {
    const from = packet.from_zone_info, to = packet.to_zone_info;
    if (!from || !to || packet.move_type === 15 || packet.move_type === 16) return;
    const origin = from.zone_type, target = to.zone_type, source = seatId(from.seat_id), dest = seatId(to.seat_id);
    const direct = known(packet.card_ids);
    const shownFrom = origin === HAND ? exposed(packet.from_visible_hand_cards) : [];
    const shownTo = target === HAND ? exposed(packet.to_visible_hand_cards) : [];
    const amount = packet.card_num || list(packet.card_ids).length || Math.max(shownFrom.length, shownTo.length);
    const realCount = amount - (target === PLAYED ? list(packet.card_ids).filter(card => card?.is_virtual).length : 0);
    const skill = packet.spell_id;
    const movingHand = origin === HAND && (target !== HAND || source !== dest);

    if (movingHand) {
      const ids = new Set([...direct, ...shownFrom].map(card => card.card_id));
      remove(source, ids, ids.size < realCount);
    }
    if (origin === HAND && target === PLAYED && skill === GU_HUO && !direct.length && realCount > 0) {
      concealed.set(dest, realCount);
      unveiled.delete(dest);
    }
    if (target === HAND && dest !== own) {
      const returned = origin === PLAYED && PUBLIC_PLAY_RETURNS.has(skill);
      let observedCards = [];
      if (origin === BOTTOM && dest === landlord) observedCards = amount === 3 && bottom.length === 3 ? bottom : direct;
      else if ((origin === HAND && source === own && movingHand) || returned) observedCards = direct;
      else if (origin === PLAYED && skill === GU_HUO && source === dest)
        observedCards = direct.filter(card => unveiled.get(source)?.has(card.card_id));
      else if (origin === DISCARD) observedCards = direct.filter(card => discards.has(card.card_id));
      else if (origin === OUTSIDE) observedCards = direct.filter(card => publicSkillPileName(card.spell_area_id || skill));
      show(dest, observedCards, { remembered: true, skill });
      show(dest, shownTo, { remembered: returned, skill });
    }
    if (origin === DISCARD) {
      if (direct.length < amount) discards.clear();
      else for (const card of direct) discards.delete(card.card_id);
    }
    if (target === DISCARD) {
      const publicIds = unveiled.get(source);
      for (const card of direct) {
        if (origin === HAND && (source === own || packet.move_type === 3)
            || origin === PLAYED && publicIds?.has(card.card_id)
            || origin === OUTSIDE && publicSkillPileName(card.spell_area_id || skill)) discards.add(card.card_id);
      }
    }
    if (origin === PLAYED) {
      const ids = unveiled.get(source);
      for (const card of direct) ids?.delete(card.card_id);
      if (direct.length < amount || !ids?.size) unveiled.delete(source);
      concealed.delete(source);
    }
  }

  function setLandlord(packet) {
    const role = list(packet?.identities).find(row => row?.identity_type === 1);
    if (role) landlord = seatId(role.seat_id);
  }

  return {
    reset,
    receive(type, packet, own) {
      if (type === start || type === snapshot || type === over) reset(type === over);
      if (stopped || !packet) return;
      if (type === snapshot) {
        setLandlord(packet.role_data);
        for (const row of list(packet.zone_data)) {
          if (row?.is_all !== true) continue;
          revealZone(row);
          if (row.from_zone_info?.zone_type === DISCARD)
            for (const card of known(row.card_ids)) discards.add(card.card_id);
          if (row.from_zone_info?.zone_type === PLAYED)
            unveiled.set(seatId(row.from_zone_info.seat_id), new Set(known(row.card_ids).map(card => card.card_id)));
        }
      } else if (type === zone) revealZone(packet);
      else if (type === roles) setLandlord(packet);
      else if (type === move) relocate(packet, own);
      else if (type === play) {
        const id = seatId(packet.seat_id), ids = new Set(known(packet.cards).map(card => card.card_id));
        if (packet.hide_put === true) {
          concealed.set(id, packet.card_num || list(packet.cards).length);
          unveiled.delete(id);
        } else {
          remove(id, ids, ids.size < (packet.card_num || ids.size));
          unveiled.set(id, ids);
          concealed.delete(id);
        }
      } else if (type === turn) observed = null;
      else if (type === skillUsed && packet.spell_id === GUAN_XING && seatId(packet.seat) === own && packet.is_use !== false) {
        const [target] = list(packet.targets);
        observed = target == null ? null : seatId(target);
      } else if (type === skillPrompt && packet.spell_id === TU_XI && packet.opt_type === 6) {
        show(seatId(packet.opt_seat), known(packet.data_cards), { remembered: true, skill: TU_XI });
      } else if (type === skillPrompt && packet.spell_id === GUAN_XING && packet.opt_type === 2
          && (seatId(packet.opt_seat) === own || list(packet.opt_seat_list).includes(own))) {
        if (observed !== own) show(observed, known(packet.data_cards), { remembered: true, skill: GUAN_XING });
        observed = null;
      }
    },
    hand(id, count) {
      if (!Number.isInteger(count) || count <= 0) {
        if (count === 0) hands.delete(id);
        return [];
      }
      const entries = [...(hands.get(id)?.values() ?? [])];
      const official = entries.filter(entry => !entry.remembered);
      if (entries.length > count) {
        // Conflicting observations cannot identify additional cards with certainty.
        for (const entry of entries) if (entry.remembered) hands.get(id).delete(entry.card.card_id);
        return official.length <= count ? official.map(entry => entry.card) : [];
      }
      return entries.map(entry => entry.card);
    },
  };
}

function rank(card) {
  return cardFace(card.card_id, card.suit, card.num, card.wild_num, card.wild_spell_id);
}

function nativeData(card) {
  return { card_id: card.card_id, dynamic_suit: card.suit || 0, dynamic_num: card.num || 0,
    dynamic_spell_id: card.dynamic_spell_id || 0, wild_num: card.wild_num || 0, wild_spell_id: card.wild_spell_id || 0 };
}

export function createPokerRevealPresentation(runtime, tracker) {
  const bindings = new Map();
  let factory;

  function bind(ui, seat) {
    let painted = false, cards = [], raw = [];
    const native = ui.refreshVisibleHandCards;
    const release = runtime.patch(ui, 'refreshVisibleHandCards', original => function (...args) {
      if (this !== ui || nativeSeat(ui) !== seat || !cards.length || seat.HandCardCount < cards.length
          || !runtime.enabled('pokerRecorder')) return Reflect.apply(original, this, args);
      painted = true;
      // Project only the paint call. The native move/selection state keeps its
      // real count, positions and reveal flags, and the renderer owns its nodes.
      return withVisualValues([
        [ui, { hasAnyVisibleHandCards: () => false, shouldShowVisibleHandCardRoot: () => true }],
        [seat, { HandCardCount: cards.length, GetVisibleHandCardByPosition: index => cards[index],
          EnsureVisibleHandCardSlots() {} }],
      ], () => original.call(ui));
    });

    function restore() {
      if (painted && !ui.destroyed && nativeSeat(ui) === seat) {
        if (seat.HandCardCount > 0) native.call(ui);
        else ui.setVisibleHandCardRootActive?.(false);
      }
      painted = false;
    }

    return {
      seat,
      update(next, create) {
        if (next.length === raw.length && next.every((value, index) => raw[index] === value)) return;
        raw = next;
        cards = next.slice().sort((left, right) => comparePokerCardsByRank(rank(left), rank(right)))
          .map(card => create(card.card_id, false, nativeData(card))).filter(Boolean);
        if (cards.length) ui.refreshVisibleHandCards();
        else restore();
      },
      dispose() { release(); restore(); },
    };
  }

  function clear(resetFactory = false) {
    for (const binding of bindings.values()) binding.dispose();
    bindings.clear();
    if (resetFactory) factory = null;
  }

  return {
    clear,
    render(scene, own) {
      if (!scene || !own || !runtime.enabled('pokerRecorder')) return clear();
      if (!factory) {
        const card = own.HandCards?.find(card => card?.PokerCardData && typeof card.constructor?.GetInstance === 'function');
        if (card) factory = card.constructor.GetInstance.bind(card.constructor);
      }
      if (!factory) return;
      const active = new Set();
      for (const ui of scene.seatContainer?.getSeatUIs?.() ?? scene.seatContainer?.seatUIs ?? []) {
        const seat = nativeSeat(ui), id = nativeSeatId(ui);
        if (!seat || seat === own || seat.IsSelf || id === undefined || !ui.visibleHandCardRoot || ui.destroyed
            || typeof ui.refreshVisibleHandCards !== 'function') continue;
        active.add(ui);
        let binding = bindings.get(ui);
        if (binding && binding.seat !== seat) { binding.dispose(); bindings.delete(ui); binding = null; }
        const cards = tracker.hand(id, seat.HandCardCount);
        if (!binding && cards.length) bindings.set(ui, binding = bind(ui, seat));
        binding?.update(cards, factory);
      }
      for (const [ui, binding] of bindings) {
        if (active.has(ui)) continue;
        binding.dispose();
        bindings.delete(ui);
      }
    },
  };
}
