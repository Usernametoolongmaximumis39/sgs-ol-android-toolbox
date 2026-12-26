// Mode 175. rank is the *highest* rank of the main body. Keep the card's
// current rank on a wildcard, and put its declared replacement in .as.
const isWild = c => !!(c.wildSkill || c.wild);
const declared = c => c.as || c.rank;
const pass = () => ({ type: 0, rank: 0, score: 0, cards: [] });
function score(type, rank, size) {
  if (type === 9999) return 1000000;
  if (type === 9000 || type === 4100 || type === 4200) {
    const wings = type === 4100 ? 2 : type === 4200 ? 4 : 0;
    return (size - wings) * 10000 + rank;
  }
  return rank;
}
function points(move) {
  return move.score ?? score(move.type, move.rank, move.cards.length);
}
function over(type, value, previous) {
  if (!type) return false;
  if (!previous?.type) return true;
  if (type === previous.type) return value > points(previous);
  return type >= 9000 && type > previous.type;
}
function group(hand, fixed) {
  const groups = Array.from({ length: 18 }, () => []);
  let wild;
  const seen = new Set();
  for (const c of hand) {
    if (!Number.isInteger(c?.rank) || c.rank < 3 || c.rank > 17 ||
        !Number.isSafeInteger(c.id) || seen.has(c.id)) throw new Error('手牌点数无效或实体编号重复');
    seen.add(c.id);
    if (isWild(c)) {
      if (wild || c.rank > 15) throw new Error('只支持一张非王牌作为癞子');
      wild = c;
    }
    if (c.as && (!fixed || !isWild(c) || !Number.isInteger(c.as) || c.as < 3 || c.as > 15)) {
      throw new Error('癞子声明无效');
    }
    if (!isWild(c) || fixed) groups[declared(c)].push(c);
  }
  return { groups, wild };
}

// Enumerate rank templates first. Expand a template to physical cards only
// after checking the previous move, so a simple follow is inexpensive.
// If exact > 0, visit only templates consuming every card (classification).
function templates(have, previous, exact, visit) {
  const used = new Uint8Array(18);
  const target = previous?.type;
  const wants = type => !target || target === type;
  const length = n => !exact || exact === n;
  function offer(type, rank, n) {
    if (!length(n)) return;
    const value = score(type, rank, n);
    if (over(type, value, previous)) visit(type, rank, value, used, n);
  }
  function wings(left, step, from, done) {
    if (left === 0) return done();
    for (let r = from; r <= 17; r++) {
      if (have[r] - used[r] < step) continue;
      used[r] += step;
      wings(left - 1, step, r, done);
      used[r] -= step;
    }
  }
  if (target === 9999) return;
  if (have[16] && have[17]) {
    used[16] = used[17] = 1;
    offer(9999, 17, 2);
    used[16] = used[17] = 0;
  }
  for (let r = 3; r <= 17; r++) {
    const count = have[r];
    if (!count) continue;
    if (wants(1)) { used[r] = 1; offer(1, r, 1); }
    if (count >= 2 && wants(2)) { used[r] = 2; offer(2, r, 2); }
    if (count >= 3 && r < 16) {
      used[r] = 3;
      offer(30, r, 3);
      for (const size of [1, 2]) {
        if (!wants(30 + size) || !length(3 + size)) continue;
        for (let t = 3; t <= 17; t++) {
          if (t === r || have[t] < size) continue;
          used[t] = size;
          offer(30 + size, r, 3 + size);
          used[t] = 0;
        }
      }
      for (let body = 4; body <= count; body++) {
        used[r] = body;
        offer(9000, r, body);
        for (const step of [1, 2]) {
          const type = 4000 + step * 100;
          const total = body + 2 * step;
          if (!wants(type) || !length(total)) continue;
          wings(2, step, 3, () => {
            if (used[r] < total) offer(type, r, total);
          });
        }
      }
    }
    used[r] = 0;
  }
  if (target && (target < 1000 || target >= 4000)) return;
  for (let width = 1; width <= 3; width++) {
    if (target && Math.floor(target / 1000) !== width) continue;
    for (let start = 3; start <= 14; start++) {
      for (let end = start; end <= 14 && have[end] >= width; end++) {
        used[end] = width;
        const runs = end - start + 1;
        if (runs < (width === 1 ? 5 : width === 2 ? 3 : 2)) continue;
        offer(width * 1000 + runs, end, runs * width);
        if (width !== 3) continue;
        for (const step of [1, 2]) {
          const type = 3000 + step * 100 + runs;
          const total = (3 + step) * runs;
          if (wants(type) && length(total)) {
            wings(runs, step, 3, () => offer(type, end, total));
          }
        }
      }
      used.fill(0, start, 15);
    }
  }
}

// A play declares cards, not a choice among possible bodies. Use one
// deterministic interpretation for equivalent physical selections.
function priority(type, rank) {
  if (type >= 4000) return 10000 + rank * 10 + (type === 4200 ? 1 : 0);
  return (rank - type % 100) * 100 + (type % 100) * 3 - Math.floor(type / 100);
}
export function classify(cards, previous = null) {
  if (!cards.length) return previous?.type ? pass() : null;
  let data;
  try { data = group(cards, true); } catch { return null; }
  if (cards.length === 1 && declared(cards[0]) !== cards[0].rank) return null;
  let best;
  templates(data.groups.map(g => g.length), previous, cards.length, (type, rank, score) => {
    if (!best || priority(type, rank) > priority(best.type, best.rank)) {
      best = { type, rank, score, cards };
    }
  });
  return best ?? null;
}
