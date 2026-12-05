import { indexHandCards, zoneKey } from '@toolbox/src/plugins/cards/model.js';

export function publicHandCount(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

export function exceedsPublicHand(state, snapshot) {
  const free = new Map();
  for (const row of snapshot.seats) {
    const n = publicHandCount(row.handCount);
    if (row.seatId !== snapshot.selfSeatId && n !== null) free.set(zoneKey(5, row.seatId), n);
  }
  for (const { locations } of Object.values(state.cards)) {
    if (locations.length !== 1 || !free.has(locations[0])) continue;
    const slots = free.get(locations[0]);
    if (slots === 0) return true;
    free.set(locations[0], slots - 1);
  }
  return false;
}

// Reconcile the native public count, shown-card cache and the packet journal before
// reducing a snapshot. The native cache may lag departures by several updates.
export function reconcilePublicHands(state, snapshot, caches) {
  const hands = indexHandCards(state);
  for (const seat of snapshot.emptySeatIds) caches.delete(seat);
  for (const row of snapshot.seats) {
    if (row.seatId === snapshot.selfSeatId) continue;
    const key = zoneKey(5, row.seatId), hand = hands.get(key), zone = state.zones[key];
    const raw = new Set(row.knownHandCardIds), previous = caches.get(row.seatId);
    const count = publicHandCount(row.handCount);
    row.handCount = count;
    const unchanged = previous && raw.size === previous.raw.size && [...raw].every(id => previous.raw.has(id));
    const missedLoss = count !== null && zone?.countExact && zone.count > count;
    const rejected = (count !== null && raw.size > count) || Boolean(unchanged && (previous.rejected || missedLoss));
    caches.set(row.seatId, { raw, rejected });
    const known = new Set(hand?.known);
    const visible = row.knownHandCardIds = rejected ? [] : [...raw].filter(id => {
      if (!previous?.raw.has(id) || known.has(id)) return true;
      // A corrected, smaller cache can identify survivors after a contradiction.
      // A repeated cached ID cannot undo a public move to a different zone.
      const item = state.cards[id];
      return previous.rejected && (!item?.seen || item.locations.includes('?'));
    });
    if (count === null || !hand) continue;
    const confirmed = new Set(visible);
    const full = confirmed.size === count;
    const overflow = new Set([...known, ...confirmed]).size > count;
    if (!full && !missedLoss && !overflow) continue;
    for (const id of [...hand.known, ...hand.possible]) {
      if (confirmed.has(id)) continue;
      const item = state.cards[id];
      const other = item.locations.filter(location => location !== key);
      if (!other.length || (missedLoss || overflow) && !other.includes('?')) other.push('?');
      item.locations = other;
    }
    if (zone) zone.order = zone.order.filter(id => confirmed.has(id));
  }
}
