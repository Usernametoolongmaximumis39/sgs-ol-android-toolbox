import { cardFace, playType } from '../replay/model.js';
import { PUBLIC_PLAY_RETURNS } from '../replay/skill-states.js';
const SEATS = [0, 1, 2];
const SKILLS = { 5: '铁骑', 13: '连营', 18: '遗计', 21: '无双', 24: '奇谋', 29: '蛊惑', 34: '双雄' };
const valid = (n, low, high) => Number.isSafeInteger(n) && n >= low && n <= high;
const rank = n => valid(n, 3, 17);
const point = (type, score) => type === 9999 ? 17 : score % 10000;
const known = c => !c?.hidden && valid(c?.id, 1, 999999) && rank(c.rank) && valid(c.suit, 1, 5);
const safeCard = c => ({ id: c.id, rank: c.rank, suit: c.suit,
  ...(valid(c.wildSkill, 1, 100) && { wildSkill: c.wildSkill }) });

function publicPlay(previous) {
  const { type, score, cards } = previous;
  const main = point(type, score);
  if (!valid(type, 1, 9999) || !valid(score, 1, 1000000) || !rank(main)) return null;
  // A carried declaration describes the target, never the covering player's cards.
  if (previous.guHuo === 'carried' && !cards && valid(previous.size, 1, 36))
    return { type, rank: main, score, size: previous.size };
  if (!cards?.length || !cards.every(known)) return null;
  return { type, rank: main, score, cards: cards.map(c => ({ ...safeCard(c),
    ...(rank(c.wild) && { as: c.wild }), ...(c.virtual && { virtual: true }) })) };
}

function publicHistory(history) {
  const out = [];
  for (const e of history) {
    if (e.hidden || !SEATS.includes(e.seat)) continue;
    if (e.type === 'pass') out.push({ seat: e.seat, type: 0, rank: 0, size: 0 });
    if (e.type !== 'play' || !valid(e.combination, 1, 9999) || !valid(e.count, 1, 64) ||
        !valid(e.score, 1, 1000000)) continue;
    const r = point(e.combination, e.score);
    if (!rank(r)) continue;
    const complete = e.cards?.length === e.count && e.cards.every(known);
    out.push({ seat: e.seat, type: e.combination, rank: r, size: e.count,
      ...(complete && { ranks: e.cards.map(c => c.rank) }) });
  }
  return out.slice(-400);
}

// A remembered card is not itself proof that it is public. Match both the
// original face-up play and the complete return, including the physical ID.
function confirmedReturn(history, seat, c) {
  if (!PUBLIC_PLAY_RETURNS.has(c.source)) return false;
  const matches = (a, b) => known(a) && known(b) && !a.virtual && !b.virtual &&
    a.id === b.id && a.rank === b.rank && a.suit === b.suit;
  let gain;
  for (let i = history.length - 1; i >= 0; --i) {
    const e = history[i];
    if (!gain) {
      if (e.type !== 'gain' || e.seat !== seat || !e.cards?.some(a => a.id === c.id)) continue;
      if (e.origin !== 'played' || e.hidden || e.skill !== c.source || !SEATS.includes(e.from) ||
          e.cards.length !== e.count || new Set(e.cards.map(a => a.id)).size !== e.count ||
          !e.cards.some(a => matches(a, c))) return false;
      gain = e;
    } else if (e.type === 'play' && e.seat === gain.from) {
      return !e.hidden && e.cards?.length === e.count && e.cards.every(known) &&
        gain.cards.every(a => e.cards.some(b => matches(a, b)));
    }
  }
  return false;
}

function publicRanks(s, p) {
  if (p.id === s.selfSeat) return [];
  const cards = new Map();
  for (const c of p.visibleHand) {
    if (!known(c) || c.virtual || s.hand.some(h => h.id === c.id)) continue;
    // The table removes this marker on play, transfer or any uncertain
    // departure. Never rebuild the landlord's hand from the initial award.
    if (c.remembered && !(p.role === 1 && c.source === '底牌' && s.bottom?.some(b =>
      known(b) && b.id === c.id && b.suit === c.suit && b.rank === c.rank)) &&
      !confirmedReturn(s.history, p.id, c)) continue;
    cards.set(c.id, c.rank);
  }
  return cards.size > p.count ? [] : [...cards.values()];
}

export function modelObservation(s) {
  if (!s?.adviceTurn || s.turnSeat !== s.selfSeat || s.phase !== 202 || s.ended || s.pending ||
      s.trustee || s.trusteePending || s.decision || s.leaving) return null;
  return project(s,s.canPass,s.adviceTurn.reference);
}

// Only for logging the native turn being delivered right now. The UI correctly
// hides adviceTurn and disables passing during trustee. Do not turn those
// permissions back on or infer a missed question from a subsequent play.
export function recordedTurn(s, prompt) {
  if (!s?.trustee) return modelObservation(s);
  if (!s.completeHand || s.turnSeat !== s.selfSeat || s.phase !== 202 || s.ended || s.pending ||
      s.decision || s.leaving || prompt?.seat !== s.selfSeat || !prompt.optionKey ||
      prompt.actionable !== true || typeof prompt.canPass !== 'boolean') return null;
  return project(s,prompt.canPass,prompt.reference);
}

// This is the only wire projection. Never serialize a table, transport event,
// user, snapshot, skill menu, option key, or even a whole hand-card object.
function project(s,canPass,reference) {
  const { selfSeat: seat, hand } = s;
  const rows = SEATS.map(i => s.seats.find(p => p.id === i));
  if (!SEATS.includes(seat) || rows.some(p => !p || !valid(p.count, 1, 36)) ||
      rows.filter(p => p.role === 1).length !== 1 || rows.filter(p => p.role === 3).length !== 2 ||
      !hand.length || hand.length > 28 || hand.length !== rows[seat].count || !hand.every(c => known(c) && !c.virtual) ||
      hand.filter(c => c.wildSkill).length > 1 ||
      new Set(hand.map(c => c.id)).size !== hand.length) return null;
  const previous = reference && publicPlay(reference);
  if (canPass ? !previous || !SEATS.includes(reference.seat) : reference !== null) return null;
  const heroes = rows.map(p => valid(p.generalId, 8000, 8048) ? p.generalId - 7999 : 0);
  const skillUses = rows.map((p, i) => p.skillUses[heroes[i]] ?? 0);
  const skill = heroes[seat], uses = skillUses[seat];
  const next = rows.findIndex(p => p.showSeat === (rows[seat].showSeat + 1) % 3);
  const allowedSkills = s.skills.filter(v => v.id === skill && SKILLS[v.id] && v.enabled).map(v => v.id);
  const marks = rows[seat].skillStates;
  const must = !canPass && marks.find(m => m.id === 100022)?.cards?.[0];
  const requiredCardId = must && hand.some(c => c.id === must) ? must : null;
  if (must && !requiredCardId) return null;
  const held = new Set(marks.find(m => m.id === 100018)?.cards || []);
  const remaining = Array.from({ length: 18 }, (_, i) => i < 3 ? 0 : s.remaining?.[i]);
  return {
    seat, landlord: rows.findIndex(p => p.role === 1), counts: rows.map(p => p.count),
    hand: hand.map(c => ({ ...safeCard(c), ...(held.has(c.id) && { yiji: true }) })),
    previous, previousSeat: reference?.seat ?? null, canPass,
    skill, uses, heroes, skillUses, history: publicHistory(s.history),
    allowedSkills,
    ...(valid(s.rate, 1, 2047) && { rate: s.rate }),
    ...(requiredCardId && { requiredCardId }),
    ...(SEATS.includes(next) && next !== seat && { next }),
    ...(remaining.every(x => valid(x, 0, 4)) && { remaining }),
    visibleRanks: rows.map(p => publicRanks(s, p)),
  };
}

function label(c) { return c.symbol + c.face; }
export function describeMove(row, input) {
  const m = row?.move;
  if (!valid(m?.type, 0, 9999) || !Array.isArray(m.cards) ||
      m.cards.length > input.hand.length + 1 || (m.skill && !input.allowedSkills.includes(m.skill))) return null;
  if (m.type === 0) return input.canPass && !m.cards.length ? { title: '不出', cards: '' } : null;
  if (!m.cards.length) return null;
  const seen = new Set();
  let virtual = false;
  const cards = [];
  for (const c of m.cards) {
    if (!c || seen.has(c.id)) return null;
    seen.add(c.id);
    if (c.virtual && m.skill === 13 && !virtual && rank(c.rank)) {
      cards.push('虚' + cardFace(0, 0, c.rank).face);
      virtual = true;
      continue;
    }
    const held = input.hand.find(card => card.id === c.id);
    if (!held) return null;
    const declared = c.as || c.rank || held.rank;
    if (!rank(declared)) return null;
    const from = label(cardFace(held.id, held.suit, held.rank));
    cards.push(declared === held.rank ? from : from + '→' + cardFace(0, 0, declared).face);
  }
  if (input.requiredCardId && !seen.has(input.requiredCardId)) return null;
  const title = (m.skill ? SKILLS[m.skill] + (m.bluff ? '虚报' : '') + ' · ' : '') + playType(m.type, m.cards.length);
  return { title, cards: cards.join(' ') };
}
