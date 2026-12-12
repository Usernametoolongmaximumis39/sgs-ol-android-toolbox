// Correlation state is reducer-owned and JSON serializable. No protocol is sent.
const TOP = 0xff00, BOTTOM = 0, UNKNOWN = 0xff02;
const TEMP_SKILLS = new Set([987, 988, 3483, 3208, 3776, 3903, 7011]);
// Their exchange window exposes the revealed block plus a hand row; the
// swapped-in hand card joins the block at the vacated display slot.
const EXCHANGE_WINDOW_SKILLS = new Set([987, 988, 3903]);
const idsOf = values => Array.isArray(values) && values.length <= 2000 && values.every(v => Number.isInteger(v) && v > 0 && v < 65535) && new Set(values).size === values.length ? values.slice() : [];
const seat = value => Number.isInteger(value) && value >= 0 && value < 255;
function memory(state) {
  state.pending ||= {};
  const epoch = `${state.sessionId}:${state.turn}`;
  let m = state.pending.legacy;
  if (!m || m.epoch !== epoch) state.pending.legacy = m = { epoch, session: state.sessionId, jianzhi: {}, colors: {}, judgments: {}, zuolian: {}, temp: {}, yanxi: {}, qie: {}, qi: m?.session === state.sessionId ? m.qi : {}, qiReady: m?.session === state.sessionId && m.qiReady, qiIds: m?.session === state.sessionId ? m.qiIds : undefined, moveIndex: 0 };
  return m;
}
const exact = (state, id, key) => state.cards[id]?.locations?.length === 1 && state.cards[id].locations[0] === key;
const members = (state, key) => Object.values(state.cards).filter(c => exact(state, c.id, key)).map(c => c.id);
const suit = (state, id) => Number(state.cardMeta?.[id]?.suit ?? state.cardMeta?.[id]?.color);
function present(state, values, key) { return values.length > 0 && values.every(id => exact(state, id, key)); }
function applyQiOwners(state, m, h) {
  if (!m.qiReady) return;
  for (const [owner, values] of Object.entries(m.qi)) for (const id of values) {
    const c = state.cards[id];
    if (c && (!m.qiIds?.length || m.qiIds.includes(id)) && exact(state, id, h.zoneKey(5, Number(owner)))) {
      c.qiOwner = Number(owner);
      if (!c.tags.includes('炁')) c.tags.push('炁');
    }
  }
}
function traceUpdate(trace, values) {
  if (!trace || !trace.valid || !Array.isArray(values)) return;
  if (values.length === 1) { trace.closed = true; return; }
  const [from, to, logical] = values;
  const size = trace.original.length;
  if (values.length !== 3 || !values.every(Number.isInteger) || from < 0 || to < 0 || from >= size * 2 || to >= size * 2 || logical < 0) { trace.valid = false; return; }
  const id = trace.logical[from];
  if ([987, 988].includes(trace.skill)) {
    // GuanXu exchanges one external hand slot with one pile slot. It does
    // not reorder the logical list like a GuanXing drag operation.
    let selected, destination;
    if (!id && to < size) {
      selected = trace.original.find(card => trace.grid[card] === to) ||
        (trace.displaced?.length === 1 ? trace.displaced[0] : undefined);
      destination = from;
    } else if (id && trace.grid[id] < size && to >= size) {
      selected = id; destination = to;
    }
    if (selected) {
      for (const previous of trace.displaced || []) if (previous !== selected)
        trace.grid[previous] = trace.original.indexOf(previous);
      trace.displaced = [selected]; trace.grid[selected] = destination;
    }
    trace.seen = true; return;
  }
  // An external hand card is not known merely because its slot is known.
  if (!id) {
    const displaced = trace.original.find(card => trace.grid[card] === to);
    if (displaced) { trace.grid[displaced] = from; trace.displaced = [displaced]; }
    trace.seen = true; return;
  }
  const old = trace.grid[id], swapped = trace.original.find(card => trace.grid[card] === to);
  if (swapped) trace.grid[swapped] = old;
  else if ((old < size) !== (to < size)) {
    for (const other of trace.original) if (other !== id && (trace.grid[other] < size) === (old < size) && trace.grid[other] > old)
      trace.grid[other]--;
  }
  trace.grid[id] = to;
  trace.logical.splice(from, 1); trace.logical.splice(logical % size, 0, id);
  trace.seen = true;
}

/** Call once for each normalized incoming event, before the normal reducer. */
export function legacyEvent(state, data, seq, type, h) {
  if (data?.isSend) return;
  const m = memory(state), skill = Number(data.SpellID), who = Number(data.SeatID);
  if (type === 'GsCUpdateRoleDataExNtf') {
    if (!data.IsSpell || !seat(who)) return;
    const id = Number(data.DataID), value = data.Datas?.[0];
    if (id === 3652) {
      delete m.jianzhi[who];
      if (Number.isInteger(value) && value >= 0 && (value & ~30) === 0) m.jianzhi[who] = { mask: value, cards: null };
    } else if (id === 3653) { if (m.jianzhi[who]) m.jianzhi[who].cards = null; }
    else if (id === 3571 && [1, 2].includes(value)) m.colors[who] = value;
  }
  if (type === 'PubGsCUseSpell') {
    if (skill === 3653 && Number(data.EffectIndex) === 0 && m.jianzhi[who]) {
      m.jianzhi[who].cards = m.jianzhi[who].mask ? [] : null;
      delete m.jianzhi[who].remaining;
    }
    if (skill === 3571 && Number(data.EffectIndex) === 1 && seat(who)) m.judgments[who] = [];
    if (skill === 361 && seat(who)) {
      delete m.xiashu;
      const dest = idsOf(data.DestSeatIDs?.map(v => v + 1)).map(v => v - 1);
      if (dest.length === 1 && seat(dest[0]) && dest[0] !== who) m.xiashu = { caster: who, target: dest[0], shown: [], choice: 0 };
    }
    if ([3730, 3731].includes(skill) && seat(who) && Array.isArray(data.DestSeatIDs) && data.DestSeatIDs.length === 1 && seat(data.DestSeatIDs[0])) m.qiTransfer = { victim: data.DestSeatIDs[0], recipient: who, moveIndex: m.moveIndex };
  }
  if (type === 'CGsRoleSpellOptRep') {
    if (skill === 361 && Number(data.Type) === 22 && who === m.xiashu?.caster && [1, 2].includes(data.Datas?.[0])) m.xiashu.choice = data.Datas[0];
    const trace = Object.values(m.temp).find(t => t.actor === who && t.skill === skill);
    if (Number(data.Type) === 12) traceUpdate(trace, data.Datas);
    // The global reconnect result supplies explicit public qi identities.
    if (skill === 0 && Number(data.Type) === 72) { const qiIds = idsOf(data.Datas); m.qiReady = qiIds.length > 0; m.qiIds = qiIds; for (const id of qiIds) {
      state.cards[id] ||= { id, locations: ['?'], tags: [], seen: true, lastSeq: seq };
      if (!state.cards[id].tags.includes('炁')) state.cards[id].tags.push('炁');
    } applyQiOwners(state, m, h); }
  }
  if (type === 'MsgClientOperateInGameNtf' && Number(data.Type) === 0 && Number(data.MsgID) === 13) {
    const traces = Object.values(m.temp).filter(t => t.actor === who && t.original.some(id => !t.returned.includes(id)));
    if (traces.length === 1) traceUpdate(traces[0], data.MData);
  }
  if (type === 'GsCRoleOptTargetNtf' && [7016, 7017].includes(skill) && Number(data.SrcSeatID) === state.selfSeatId) {
    const validated = state.pending[`legacyCandidates:${skill}:${data.SrcSeatID}`];
    const values = validated?.turn === state.turn ? idsOf(validated.ids) : [], target = Number(validated?.target);
    if (values.length === 3 && seat(target)) {
      const handKey = h.zoneKey(5, target), pile = state.zones[h.zoneKey(1)];
      const knownHand = values.filter(id => exact(state, id, handKey)), knownPile = values.filter(id => pile?.top?.slice(0, 2).includes(id));
      const handCandidates = values.filter(id => !knownPile.includes(id));
      m.yanxi[skill] = { values, target, knownHand, handCandidates };
      if (handCandidates.length === 1) h.reveal(state, handCandidates, handKey, seq);
    }
  }
  if (type === 'ClientHappyGetFriendHandcardRep') {
    const target = Number(data.SeatID ?? data.seatId), values = idsOf(data.CardIDs ?? data.Cards);
    if ((data.error_id === undefined || [0, 1].includes(Number(data.error_id))) && seat(target) && values.length && state.turn <= 1 && (state.phase === null || state.phase === 0)) {
      m.qi[target] = values;
      for (const id of m.qiReady ? values.filter(id => !m.qiIds?.length || m.qiIds.includes(id)) : []) {
        h.locate(state, id, h.zoneKey(5, target), seq, '炁');
        state.cards[id].qiOwner = target;
      }
    }
  }
  if ([3730, 3731].includes(skill)) {
    m.qiReady = true;
    applyQiOwners(state, m, h);
  }
  if (type === 'SmsgGamePlayerDead') {
    const victim = Number(data.SeatID), recipient = Number(data.MurSeatID ?? data.MurderSeatID);
    if (seat(victim)) m.qiDeath = { victim, recipient: seat(recipient) ? recipient : null, moveIndex: m.moveIndex };
  }
}

/** Returns only identities supported by the complete local correlation chain. */
export function legacyBeforeMove(state, data, seq, h) {
  if (data?.isSend) return {};
  const m = memory(state), skill = Number(data.SpellID), from = Number(data.FromZone), to = Number(data.ToZone), count = Number(data.CardCount);
  const fromSeat = Number(data.FromID), toSeat = Number(data.ToID), actor = Number(data.SrcSeatID), move = Number(data.MoveType);
  const supplied = idsOf(data.CardIDs), fromKey = h.zoneKey(from, fromSeat, data.FromZoneParam);
  const result = {};
  m.moveIndex++;
  for (const key of ['jieliDeferred', 'tianhouDeferred']) {
    const d = m[key];
    if (d && m.moveIndex - d.moveIndex > 1) {
      delete m[key];
      const pile = state.zones[d.deck];
      if (pile?.top?.length && !pile.top.some(id => id > 0)) pile.top = [];
    }
  }
  if (!Number.isInteger(count) || count <= 0 || count > 2000) return result;
  const candidate = values => { if (values?.length === count && present(state, values, fromKey)) result.ids = values.slice(); };
  if (skill === 3694 && from === 0 && to === 1 && Number(data.ToPosition) === TOP + 1 && move === 19) return { ids: [], position: UNKNOWN, destination: UNKNOWN, hiddenCreation: true };
  if (from === to && fromSeat === toSeat && (skill === 7011 && move === 19 || skill === 3744 && move === 21)) return { suppressReveal: true };
  if (skill === 361 && m.xiashu && from === 5 && to === 5 && fromSeat === m.xiashu.target) {
    const x = m.xiashu;
    if (toSeat === fromSeat && move === 21 && supplied.length === count) x.shown = supplied;
    if (toSeat === x.caster && move === 18) {
      delete m.xiashu;
      if ([1, 2].includes(x.choice) && x.shown.length && present(state, x.shown, fromKey)) {
        if (x.choice === 1) candidate(x.shown);
        else {
          const all = members(state, fromKey);
          if (state.zones[fromKey]?.count === all.length) candidate(all.filter(id => !x.shown.includes(id)));
        }
      }
    }
  }
  if (skill === 3653 && from === 2 && to === 5 && [8, 15].includes(move)) {
    const x = m.jianzhi[actor];
    if (x?.cards) {
      if (x.remaining === undefined) x.remaining = x.cards.filter(id => x.mask & (1 << suit(state, id)));
      if (x.cards.every(id => [1, 2, 3, 4].includes(suit(state, id)))) {
        if (supplied.length) {
          if (supplied.every(id => x.remaining.includes(id))) x.remaining = x.remaining.filter(id => !supplied.includes(id));
          else x.cards = null;
        } else if (count === x.remaining.length) { candidate(x.remaining); x.cards = null; }
        // A proper subset has a known candidate set, not an ordered identity list.
      }
    }
  }
  if (skill === 3571 && from === 8 && to === 5 && move === 8) {
    const color = m.colors[toSeat], colors = color === 1 ? [1, 2] : color === 2 ? [3, 4] : [];
    candidate((m.judgments[toSeat] || []).filter(id => colors.includes(suit(state, id))));
    delete m.judgments[toSeat];
  }
  if (skill === 3488) {
    if (from === 5 && to === 10 && move === 11 && !supplied.length) {
      const id = m.zuolian[fromSeat]; if (id) { candidate([id]); m.zuolianStack = result.ids?.[0]; }
    } else if (from === 10 && [1, 2].includes(to) && move === 11 && !supplied.length) { candidate([m.zuolianStack]); delete m.zuolianStack; }
  }
  if (skill === 780 && from === 5 && to === 1 && m.wengua?.[fromSeat]) {
    const id = m.wengua[fromSeat];
    delete m.wengua[fromSeat];
    if (fromSeat !== state.currentSeatId && count === 1) candidate([id]);
  }
  if (skill === 3543 && from === 2 && to === 1 && !supplied.length) {
    const order = state.zones[fromKey]?.order || [];
    const last = m.lastDiscard;
    const ownDiscard = last && last.owner === actor && last.moveIndex + 1 === m.moveIndex;
    const batch = ownDiscard ? last.ids : order;
    const red = batch.filter(id => [1, 2].includes(suit(state, id)));
    if (ownDiscard) {
      // The immediately preceding public batch bounds the candidates, even before suits load.
      const eligible = batch.filter(id => ![3, 4].includes(suit(state, id)));
      candidate((eligible.length === count ? eligible : red).reverse());
    } else if (state.zones[fromKey]?.count === order.length && batch.every(id => [1, 2, 3, 4].includes(suit(state, id)))) {
      candidate(red.reverse());
    }
  }
  if ([7016, 7017].includes(skill) && to === 5 && count === 1 && actor === state.selfSeatId) {
    const x = m.yanxi[skill];
    if (x) {
      if (supplied.length) x.values = x.values.filter(id => !supplied.includes(id));
      else if (from === 5 && fromSeat === x.target) candidate(x.handCandidates.filter(id => x.values.includes(id)));
      else if (x.values.length === 1) candidate(x.values);
      if (result.ids) x.values = x.values.filter(id => !result.ids.includes(id));
    }
  }
  if ([3730, 3731].includes(skill) && from !== 2 && to === 5 && fromSeat !== toSeat) m.qiTransfer = { victim: fromSeat, recipient: toSeat, moveIndex: m.moveIndex };
  if (m.qiReady && from === 2 && to === 5 && !supplied.length) {
    const relation = [m.qiTransfer, m.qiDeath].find(x => x && x.recipient === toSeat && m.moveIndex - x.moveIndex <= 1);
    if (relation) {
      const values = members(state, fromKey).filter(id => state.cards[id].qiOwner === relation.victim);
      candidate(values);
      delete m.qiTransfer; delete m.qiDeath;
    }
  }
  if ([987, 988].includes(skill)) {
    if (from === 1 && to === 10) result.position = TOP;
    if (from === 10 && to === 1) result.destination = TOP;
  }
  if (skill === 7011) {
    if (from === 1 && [8, 10].includes(to)) result.position = TOP;
    if ([8, 10].includes(from) && to === 1) result.destination = TOP;
  }
  if (skill === 3245) {
    if (from === 1 && [3, 5, 8, 10].includes(to)) result.position = TOP;
    if ([3, 5, 8, 10].includes(from) && to === 1) result.destination = TOP;
  }
  if (TEMP_SKILLS.has(skill) && [8, 10].includes(from)) {
    const trace = m.temp[`${actor}:${skill}:${from}`];
    if (trace?.valid && (trace.seen || trace.closed)) {
      const available = trace.original.filter(id => !trace.returned.includes(id) && exact(state, id, fromKey));
      const destination = result.destination ?? Number(data.ToPosition);
      if (to === 1 && [TOP, BOTTOM].includes(destination)) {
        const size = trace.original.length;
        const selected = available
          .filter(id => destination === TOP ? trace.grid[id] < size : trace.grid[id] >= size)
          .sort((a, b) => trace.grid[a] - trace.grid[b]);
        let ordered = selected.length === count ? selected : null;
        if (!ordered && selected.length === count - 1 && count > 1 && EXCHANGE_WINDOW_SKILLS.has(skill)) {
          // The exchanged hand card is outside the deck trace. Put it back in
          // the single vacated grid slot instead of appending it to the block.
          const external = members(state, fromKey).filter(id => !trace.original.includes(id) && !trace.returned.includes(id));
          if (external.length === 1) {
            const used = new Set(selected.map(id => trace.grid[id]));
            const missing = [];
            for (let grid = destination === TOP ? 0 : size; grid < (destination === TOP ? size : size * 2); grid++)
              if (!used.has(grid)) missing.push(grid);
            if (missing.length === 1) {
              const gridOf = id => id === external[0] ? missing[0] : trace.grid[id];
              ordered = [...selected, external[0]].sort((a, b) => gridOf(a) - gridOf(b));
            }
          }
        }
        if (ordered) candidate(destination === TOP ? ordered.slice().reverse() : ordered);
      } else if (to === 5 && [987, 988, 3776].includes(skill)) {
        if (skill === 3776 && available.length === count) candidate(available);
        else candidate((trace.displaced || []).filter(id => available.includes(id)));
      }
    }
    if (skill === 3208 && to === 5 && !supplied.length) {
      const order = state.zones[fromKey]?.order || [];
      if (count === 1 && order.length === state.zones[fromKey]?.count) candidate(order.slice(0, 1));
    }
  }
  if ([987, 988].includes(skill) && from === 10 && to === 1 && !supplied.length && !result.ids) {
    const lifted = m.guanxuPile?.[fromKey];
    if (!m.guanxuExchanged?.[fromKey] && lifted?.length === count && members(state, fromKey).length === count) {
      candidate(lifted);
    }
  }
  if (skill === 3483) {
    const exchange = state.pending[`legacyExchange:${skill}:${actor}`];
    if (from === 1 && to === 10) {
      result.position = TOP;
      if (!supplied.length && exchange?.turn === state.turn && exchange.pile?.length === count && present(state, exchange.pile, fromKey)) {
        result.ids = exchange.pile.slice();
      }
    }
    if (from === 10 && to === 1) {
      result.destination = TOP;
      if (!supplied.length) {
        const lifted = m.jieliPile?.[fromKey];
        if (!m.jieliExchanged?.[fromKey] && lifted?.length === count && members(state, fromKey).length === count && present(state, lifted, fromKey)) {
          result.ids = lifted.slice();
        } else {
          const hand = m.jieliHands?.[fromKey] || [];
          const all = members(state, fromKey);
          if (hand.length && all.length === state.zones[fromKey]?.count && all.length === count + hand.length) {
            // The server returns the deck group before identifying the swapped hand
            // group. Defer identities until that next public result disambiguates it.
            m.jieliDeferred = { source: fromKey, all, handCount: hand.length, count, actor, deck: h.zoneKey(1), destination: TOP, moveIndex: m.moveIndex };
          }
        }
      }
    }
  }
  if (skill === 3903) {
    const exchange = state.pending[`legacyExchange:${skill}:${actor}`];
    if (from === 1 && to === 10) {
      result.position = TOP;
      const topPile = exchange?.topPile ?? exchange?.pile;
      if (!supplied.length && exchange?.turn === state.turn && topPile?.length === count && present(state, topPile, fromKey)) {
        result.ids = topPile.slice();
      }
    }
    if (from === 10 && to === 1) {
      result.destination = TOP;
      if (!supplied.length && !result.ids) {
        const lifted = m.tianhouPile?.[fromKey];
        const hand = m.tianhouHands?.[fromKey] || [];
        const taken = m.tianhouTaken?.[fromKey] || [];
        if (!m.tianhouExchanged?.[fromKey] && lifted?.length === count && members(state, fromKey).length === count) {
          candidate(lifted);
        } else if (lifted?.length === count && hand.length === 1 && taken.length === 1 && lifted.includes(taken[0]) && !lifted.includes(hand[0])) {
          const replaced = lifted.map(id => id === taken[0] ? hand[0] : id);
          if (members(state, fromKey).length === count) candidate(replaced);
        } else if (hand.length) {
          const all = members(state, fromKey);
          if (all.length === state.zones[fromKey]?.count && all.length === count + hand.length) {
            m.tianhouDeferred = { source: fromKey, all, hand: hand.slice(), pile: lifted?.slice() || null, handCount: hand.length, count, actor, deck: h.zoneKey(1), destination: TOP, moveIndex: m.moveIndex };
          }
        }
      }
    }
  }
  return result;
}

/** Call after locations/order have been updated, including same-zone reveals. */
export function legacyAfterMove(state, data, seq, ids, h) {
  if (data?.isSend) return;
  const m = memory(state), skill = Number(data.SpellID), from = Number(data.FromZone), to = Number(data.ToZone), count = Number(data.CardCount), move = Number(data.MoveType);
  const fromSeat = Number(data.FromID), toSeat = Number(data.ToID), actor = Number(data.SrcSeatID);
  const complete = ids.length === count;
  // Use/response cleanup from the processing area identifies the card user in SrcSeatID.
  const discardOwner = [5, 6].includes(from) ? fromSeat : from === 3 && [16, 17].includes(move) ? actor : null;
  if (to === 2 && seat(discardOwner) && complete) {
    m.lastDiscard = { owner: discardOwner, ids: ids.slice(), moveIndex: m.moveIndex };
  } else delete m.lastDiscard;
  if (skill === 3653 && from === 3 && to === 2 && move === 14) {
    const x = m.jianzhi[actor];
    if (x?.cards) {
      if (!complete || ids.some(id => ![1, 2, 3, 4].includes(suit(state, id)) || x.cards.includes(id))) x.cards = null;
      else x.cards.push(...ids);
    }
  }
  if (skill === 3571 && from === 3 && to === 8 && move === 6 && seat(actor)) {
    if (complete) m.judgments[actor] = [...new Set([...(m.judgments[actor] || []), ...ids])];
    else delete m.judgments[actor];
  }
  if (skill === 3488 && from === 5 && to === 5 && move === 21 && complete && count === 1) m.zuolian[fromSeat] = ids[0];
  if (skill === 780 && [5, 6].includes(from) && to === 5 && fromSeat === state.currentSeatId && seat(toSeat) && fromSeat !== toSeat) {
    m.wengua ||= {};
    if (complete && count === 1) m.wengua[toSeat] = ids[0];
    else delete m.wengua[toSeat];
  }
  if (skill === 3659 && move === 21 && complete) for (const id of ids) {
    const item = state.cards[id];
    if (item && !item.tags.includes('捷悟')) item.tags = [...item.tags, '捷悟'].slice(-5);
  }
  if (skill === 3483) {
    if (from === 1 && to === 10) {
      const k = h.zoneKey(to, toSeat, data.ToZoneParam);
      m.jieliPile ||= {}; m.jieliExchanged ||= {};
      delete m.jieliExchanged[k];
      if (m.jieliHands) delete m.jieliHands[k];
      if (complete) m.jieliPile[k] = ids.slice();
      else delete m.jieliPile[k];
    }
    if (to === 10 && from === 5) {
      m.jieliHands ||= {}; m.jieliExchanged ||= {};
      const k = h.zoneKey(to, toSeat, data.ToZoneParam);
      m.jieliExchanged[k] = true;
      if (complete) m.jieliHands[k] = ids.slice();
      else delete m.jieliHands[k];
    }
    if (from === 10 && to === 1) {
      const k = h.zoneKey(from, fromSeat, data.FromZoneParam);
      if (m.jieliPile) delete m.jieliPile[k];
      if (m.jieliExchanged) delete m.jieliExchanged[k];
      if (m.jieliHands) delete m.jieliHands[k];
    }
    if (from === 10 && to === 5 && m.jieliDeferred) {
      const d = m.jieliDeferred;
      delete m.jieliDeferred;
      const source = h.zoneKey(from, fromSeat, data.FromZoneParam);
      if (source === d.source && actor === d.actor && complete && count === d.handCount && ids.every(id => d.all.includes(id))) {
        const returned = d.all.filter(id => !ids.includes(id));
        if (returned.length === d.count) {
          returned.forEach(id => h.locate(state, id, d.deck, seq, undefined, false));
          // Knowing the returned set does not establish its internal order.
          if (returned.length === 1 && [TOP, BOTTOM].includes(d.destination)) {
            const pile = h.zone(state, d.deck), side = d.destination === TOP ? 'top' : 'bottom';
            const order = pile[side];
            if (order[0] === null) order[0] = returned[0];
          }
        }
      }
    }
  }
  if (skill === 3903) {
    const supplied = idsOf(data.CardIDs);
    if (from === 1 && to === 10) {
      const k = h.zoneKey(to, toSeat, data.ToZoneParam);
      const exchange = state.pending[`legacyExchange:${skill}:${actor}`];
      m.tianhouPile ||= {}; m.tianhouExchanged ||= {}; m.tianhouHands ||= {}; m.tianhouTaken ||= {};
      delete m.tianhouExchanged[k]; delete m.tianhouHands[k]; delete m.tianhouTaken[k];
      if (complete) {
        const topPile = exchange?.turn === state.turn && (exchange.topPile ?? exchange.pile)?.length === count &&
          (exchange.topPile ?? exchange.pile).every(id => ids.includes(id)) ? (exchange.topPile ?? exchange.pile).slice() : null;
        m.tianhouPile[k] = topPile || (supplied.length === count ? ids.slice().reverse() : ids.slice());
      } else delete m.tianhouPile[k];
    }
    if (from === 5 && to === 10) {
      const k = h.zoneKey(to, toSeat, data.ToZoneParam);
      m.tianhouHands ||= {}; m.tianhouExchanged ||= {};
      m.tianhouExchanged[k] = true;
      if (complete) m.tianhouHands[k] = [...(m.tianhouHands[k] || []), ...ids];
      else delete m.tianhouHands[k];
    }
    if (from === 10 && to === 1) {
      const k = h.zoneKey(from, fromSeat, data.FromZoneParam);
      if (m.tianhouPile) delete m.tianhouPile[k];
      if (m.tianhouExchanged) delete m.tianhouExchanged[k];
      if (m.tianhouHands) delete m.tianhouHands[k];
      if (m.tianhouTaken) delete m.tianhouTaken[k];
    }
    if (from === 10 && to === 5) {
      const source = h.zoneKey(from, fromSeat, data.FromZoneParam);
      if (m.tianhouDeferred) {
        const d = m.tianhouDeferred;
        delete m.tianhouDeferred;
        if (source === d.source && actor === d.actor && complete && count === d.handCount && ids.every(id => d.all.includes(id))) {
          const returned = d.all.filter(id => !ids.includes(id));
          if (returned.length === d.count) {
            returned.forEach(id => h.locate(state, id, d.deck, seq, undefined, false));
            const pile = h.zone(state, d.deck);
            if (returned.length === 1 && pile.top[0] === null) {
              pile.top[0] = returned[0];
            } else if (d.hand.length === 1 && count === 1 && d.pile?.length === d.count &&
                d.pile.includes(ids[0]) && !d.pile.includes(d.hand[0])) {
              const replaced = d.pile.map(id => id === ids[0] ? d.hand[0] : id);
              if (pile.top.length >= d.count && pile.top.slice(0, d.count).every(id => id === null)) {
                for (let i = 0; i < d.count; i++) pile.top[i] = replaced[i];
              } else if (!pile.top.length) {
                pile.top = replaced.slice();
              }
            }
          }
        }
      } else {
        m.tianhouExchanged ||= {}; m.tianhouTaken ||= {};
        m.tianhouExchanged[source] = true;
        if (complete) m.tianhouTaken[source] = [...(m.tianhouTaken[source] || []), ...ids];
        else delete m.tianhouTaken[source];
      }
    }
  }
  if ([987, 988].includes(skill)) {
    const supplied = idsOf(data.CardIDs);
    if (from === 1 && to === 10) {
      const k = h.zoneKey(to, toSeat, data.ToZoneParam);
      const exchange = state.pending[`legacyExchange:${skill}:${actor}`];
      m.guanxuPile ||= {}; m.guanxuExchanged ||= {};
      delete m.guanxuExchanged[k];
      if (complete) {
        const topPile = exchange?.turn === state.turn && exchange.topPile?.length === count &&
          exchange.topPile.every(id => ids.includes(id)) ? exchange.topPile.slice() : null;
        m.guanxuPile[k] = topPile || (supplied.length === count ? ids.slice().reverse() : ids.slice());
      } else delete m.guanxuPile[k];
    }
    if (to === 10 && from === 5) {
      m.guanxuExchanged ||= {};
      m.guanxuExchanged[h.zoneKey(to, toSeat, data.ToZoneParam)] = true;
    }
    if (from === 10 && to === 5) {
      m.guanxuExchanged ||= {};
      m.guanxuExchanged[h.zoneKey(from, fromSeat, data.FromZoneParam)] = true;
    }
    if (from === 10 && to === 1) {
      const k = h.zoneKey(from, fromSeat, data.FromZoneParam);
      if (m.guanxuPile) delete m.guanxuPile[k];
      if (m.guanxuExchanged) delete m.guanxuExchanged[k];
    }
  }
  if (TEMP_SKILLS.has(skill)) {
    if (from === 1 && [8, 10].includes(to) && complete && count > 1 && seat(actor)) {
      // The exchange window lists the block in the drag-grid order; prefer it
      // over packet order so the trace matches the coordinates the client sent.
      const exchange = state.pending[`legacyExchange:${skill}:${actor}`];
      const observed = EXCHANGE_WINDOW_SKILLS.has(skill) && exchange?.turn === state.turn &&
        exchange.pile?.length === count && exchange.pile.every(id => ids.includes(id))
        ? exchange.pile.slice() : null;
      // Grid order is the game's display order, opposite the deck-removal order.
      const original = observed || ([3208, 7011, 987, 988, 3903].includes(skill) ? ids.slice().reverse() : ids.slice());
      m.temp[`${actor}:${skill}:${to}`] = { actor, skill, original, logical: original.slice(), grid: Object.fromEntries(original.map((id, i) => [id, i])), returned: [], valid: true, seen: false, closed: false };
    }
    if ([8, 10].includes(from)) {
      const trace = m.temp[`${actor}:${skill}:${from}`];
      if (trace) {
        if (complete) trace.returned.push(...ids.filter(id => trace.original.includes(id)));
        else trace.valid = false;
        if (trace.returned.length >= trace.original.length) delete m.temp[`${actor}:${skill}:${from}`];
      }
    }
  }
  // Any uncorrelated departure invalidates remembered one-card hand selections.
  if (from === 5 && !(to === 5 && fromSeat === toSeat)) {
    if (skill !== 3488) delete m.zuolian[fromSeat];
    if (skill !== 780 && m.wengua) delete m.wengua[fromSeat];
    if (m.xiashu && fromSeat === m.xiashu.target && skill !== 361) delete m.xiashu;
  }
}
