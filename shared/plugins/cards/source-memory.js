// A source describes one uninterrupted possession. Historical tags and inferred
// locations still belong to the deck model, but cannot establish a current origin.
const TRANSFERS = new Set([1, 7, 8, 11, 15, 18, 19, 20, 22, 27]);
const TEMPORARY = new Set([3, 8, 10]);
const seat = n => Number.isInteger(n) && n >= 0 && n < 255;
// A spell that caused a draw tells us nothing about who else saw the face.
// Keep transfers and cards taken from exposed zones. A private picker by
// itself is not evidence of a transfer.
function usefulSource({ from, giver, holder, move, skill }) {
  if (skill === 6 && [1, 3, 8, 10].includes(from)) return true;
  if (from === 5) return seat(giver) && giver !== holder;
  if (from === 2 || from === 6 || from === 7) return true;
  return !!skill && (from === 3 || (from === 8 || from === 10) && (move === 11 || move === 27));
}
const here = (state, id, key) => {
  const card = state.cards[id];
  return card?.seen && card.locations.length === 1 && card.locations[0] === key;
};

export function rememberSources(state, data, source, target, supplied, moved, count, move, spell, actor) {
  // Use only the actual visible IDs accepted by move(). In particular a public
  // count, a uniquely deducible last card or a prior skill prompt is insufficient.
  const exact = data.CardIDs?.length === count && supplied.length === count && moved.length === count &&
    supplied.every((id, index) => Number.isSafeInteger(id) && id > 0 && id < 65535 && id === moved[index]);
  if (!exact) {
    for (const [id, old] of Object.entries(state.origins || {})) {
      if (old.at === source.key) delete state.origins[id];
    }
    return;
  }

  const skill = Number.isInteger(spell) && spell > 0 && spell < 65535 ? spell : 0;
  const hand = target.kind === 5 && seat(target.seatId);
  const bridge = TEMPORARY.has(target.kind) && skill && seat(actor);
  const validSource = source.kind >= 0 && source.kind <= 12 &&
    (![5, 6, 7].includes(source.kind) || seat(source.seatId));
  const allowed = validSource && TRANSFERS.has(move) && source.key !== target.key && (hand || bridge);
  for (const id of supplied) {
    const old = state.origins?.[id];
    if (old) delete state.origins[id];
    if (!allowed || !here(state, id, target.key)) continue;

    // A choice or exchange can go through a visible temporary zone. Only
    // carry the original location across matching steps of that same effect.
    // Moving through a hand, discard or pile always starts a fresh source.
    const linked = TEMPORARY.has(source.kind) && old?.at === source.key &&
      skill && skill === old.skill && seat(actor) && actor === old.actor && old.turn === state.turn;
    // A pile card taken after a public reveal on the table has been seen.
    // Going through a private selection window provides no such evidence.
    const from = linked && !(old.from === 1 && source.kind === 3) ? old.from : source.kind;
    const giver = linked ? old.giver : [5, 6, 7].includes(from) && seat(source.seatId) ? source.seatId : null;
    if (!skill && from !== 2 && giver === null) continue;
    const entry = { at: target.key, holder: hand ? target.seatId : null,
      from, giver, skill, actor: skill && seat(actor) ? actor : null, move, turn: state.turn };
    if (bridge || usefulSource(entry)) (state.origins ||= {})[id] = entry;
  }
}

export function pruneSources(state, previous, event, data) {
  if (!state.origins) return;
  const switched = seat(previous.selfSeatId) && state.selfSeatId !== previous.selfSeatId;
  if (!state.active || !state.connected || switched || data.IsResume || event === 'toolbox:gap' ||
      event === 'MsgReconnectGame' || event === 'MsgReconnectGameHand' || event === 'ClientLoginRep') {
    delete state.origins;
    return;
  }
  const replaced = id => {
    if (!seat(id)) return false;
    if (Array.isArray(data.emptySeatIds) && data.emptySeatIds.includes(id)) return true;
    const before = previous.seats[id], now = state.seats[id];
    return before && (!now || before.name && now.name && before.name !== now.name);
  };
  for (const [id, entry] of Object.entries(state.origins)) {
    const ended = entry.holder === null ? entry.turn !== state.turn : state.seats[entry.holder]?.dead;
    if (ended || !here(state, id, entry.at) || replaced(entry.holder) || replaced(entry.giver) || replaced(entry.actor))
      delete state.origins[id];
  }
  if (!Object.keys(state.origins).length) delete state.origins;
}

export function handSource(state, id) {
  const entry = state.origins?.[id];
  if (!entry || !state.active || !state.connected || !seat(state.selfSeatId) || !seat(entry.holder) || state.seats[entry.holder]?.dead ||
      entry.at !== '5:' + entry.holder || !here(state, id, entry.at)) return null;
  return entry.shown || usefulSource(entry) ? entry : null;
}
