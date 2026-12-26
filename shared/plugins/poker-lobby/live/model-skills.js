// Deterministic fallback for independent actions. Only the current local menu,
// this player's hand and already published actions are available here.
import { classify } from './model-moves.js';

const caps = { 1:3, 3:2, 7:3, 8:3, 10:4, 20:2, 22:2, 25:2, 37:1, 38:1, 42:3, 44:2, 47:5 };
export const independentSkill = id => Number.isInteger(id) && !!caps[id];
const count = (h, r) => h.filter(c => c.rank === r).length;
const best = (rows, score) => rows.slice().sort((a, b) => score(b) - score(a))[0];
const without = (h, c) => h.filter(t => t.id !== c.id);
const face = c => !c.hidden && !c.disabled && Number.isInteger(c.rank) && c.rank >= 3 && c.rank <= 17;
function linked(h, r) {
  for (let start = Math.max(3, r - 4); start <= Math.min(r, 10); start++)
    if ([0,1,2,3,4].every(i => start + i === r || h.some(c => c.rank === start + i))) return true;
  return false;
}
function value(h, c) {
  const r = c.rank, n = count(h, r);
  return c.wildSkill || r >= 16 ? 100 : r + (r >= 14 ? 10 : 0)
    + (n >= 3 ? 55 : n === 2 ? 8 : n === 1 ? 4 : linked(h, r) ? 11 : 0);
}
function cost(h, c) {
  const rest = without(h,c);
  const n = count(h,c.rank);
  // Discard isolated low cards first, preserve existing groups and runs.
  return value(rest,c) + (n >= 3 ? 25 : n === 2 ? 12 : linked(rest,c.rank) ? 14 : 0);
}
function finish(h, previous) {
  return h.length > 0 && !!classify(h, previous);
}
function seats(s) {
  const self = s.seats.find(p => p.id === s.selfSeat);
  if (!self || s.seats.length !== 3 || s.seats.filter(p => p.role === 1).length !== 1
      || s.seats.filter(p => p.role === 3).length !== 2) return null;
  const ally = p => self.role === 3 && p.role === 3 && p.id !== self.id;
  const foes = s.seats.filter(p => p.role !== self.role && Number.isInteger(p.count) && p.count > 0)
    .sort((a,b) => a.count - b.count);
  return { self, mate:s.seats.find(ally), foes };
}

// Save both uses for opponents. A short hand can finish immediately,
// a 6–10 card hand can lose part of a combination. Never infer hidden ranks.
function lifeTarget(s, allowed) {
  const table = seats(s);
  if (!table || !s.completeHand || s.hand.length !== table.self.count ||
      table.self.generalId !== 8043 || table.self.skillUses?.[44] >= caps[44] ||
      s.skills?.some(x => x.id === 44 && x.remaining === 0) ||
      s.history.filter(e => e.type === 'skill' && e.seat === s.selfSeat && e.skill === 44).length >= caps[44]) return;
  return table.foes.find(p => allowed.includes(p.id) && p.count <= 10 && p.count !== 5)?.id;
}

export function activeChoice(s, input, preview) {
  const k = input?.skill;
  if (!independentSkill(k) || !preview || !s.completeHand || !s.adviceTurn || s.decision || s.pending ||
      input.requiredCardId || !s.skills.some(x => x.id === k && x.enabled && x.remaining !== 0)) return null;
  const table = seats(s);
  if (!table || table.self.count !== s.hand.length || table.self.generalId !== 7999 + k) return null;
  const { self, mate, foes } = table, h = s.hand, prev = input.previous;
  // 暴虐 effect 1 is announced before 强易, with no use count. Only
  // effect 0 consumes the active use. Still honour the native counter.
  const history = s.history.filter(e => e.type === 'skill' && e.seat === self.id && e.skill === k
    && !(k === 37 && e.effect === 1));
  if (Math.max(input.uses, history.length) >= caps[k] || !foes.length || h.length >= 27 ||
      finish(h, prev) || (prev && mate && input.previousSeat === mate.id && mate.count <= 2 && k !== 44)) return null;
  const menu = preview(k);
  if (!menu || menu.key !== s.adviceTurn.key) return null;
  const { cards, targets, choices } = menu;
  const enemy = foes.find(p => targets.includes(p.id));
  const pick = (ids = [], target, option) => ({
    kind:'active', skill:k, ids, target, option, label:'发动' + (s.skills.find(x => x.id === k).label || k)
  });
  const cheap = list => best(list, c => (finish(without(h,c), prev) ? 200 : 0) - cost(h,c));
  const seen = new Set(history.flatMap(e => e.targets || []));
  switch (k) {
    case 42: {
      const score = c => {
        const next = [...h, { ...c, id:-1 }];
        if (finish(next, prev)) return 200;
        const n = count(h,c.rank);
        if (n === 1 && linked(h,c.rank)) return 0;
        if (n === 3) return 100 + c.rank;
        const beatsPair = prev?.type === 2 && c.rank > prev.rank && n === 1;
        const completesTriple = n === 2 && !linked(h,c.rank);
        return value(h,c) + (beatsPair ? 40 : 0) + (completesTriple ? 12 : 0);
      };
      const c = best(cards.filter(c => face(c) && !c.wildSkill && c.rank < 16), score);
      if (c && score(c) >= 15) return pick([c.id]);
      break;
    }
    case 44: {
      const id = lifeTarget(s, targets);
      if (id != null) return pick([], id);
      break;
    }
    case 1: {
      if (prev || h.length < 2) break;
      const target = mate ? (mate.count >= 5 ? mate : null) : enemy;
      if (!target || !targets.includes(target.id)) break;
      const c = cheap(cards.filter(c => face(c) && !c.wildSkill && c.rank <= (mate ? 15 : 11)));
      if (c && (finish(without(h,c), null) || (mate ? c.rank >= 13 && cost(h,c) < 30 : cost(h,c) <= 11)))
        return pick([c.id], target.id);
      break;
    }
    case 3: {
      const p = [...foes, mate].find(p => p && p.count >= 3 && targets.includes(p.id) && !seen.has(p.id));
      if (h.length >= 5 && p) return pick([], p.id);
      break;
    }
    case 7: {
      const c = best(cards.filter(face), c => -cost(h,c));
      if (!prev && h.length > 1 && c && cost(h,c) <= 10) return pick([c.id]);
      break;
    }
    case 8: {
      const left = new Set(h.slice(0,Math.ceil(h.length/2)).map(c => c.id));
      const c = cheap(cards.filter(c => face(c) && left.has(c.id) && !c.wildSkill));
      if (enemy?.count >= 6 && h.length > 1 && c && (cost(h,c) <= 13 || finish(without(h,c),prev)))
        return pick([c.id],enemy.id);
      break;
    }
    case 10:
      if (h.length <= 25 && (!prev || !mate || input.previousSeat !== mate.id)) return pick();
      break;
    case 20: {
      // Draw to repair a fragmented hand or a blocked follow. Avoid
      // repeatedly drawing before playing, and avoid breaking a short exit.
      const source = foes.find(p => p.id === input.previousSeat);
      if (prev && !source) break;
      const blocked = prev && [1,2,30].includes(prev.type) &&
        !h.some(c => c.rank > prev.rank && count(h,c.rank) >= (prev.type === 30 ? 3 : prev.type));
      const urgent = blocked && source.count <= 3;
      const last = s.history.slice().reverse().find(e => e.seat === self.id && (e.type === 'play' || e.type === 'skill'));
      if (!urgent && last?.type === 'skill' && last.skill === k) break;
      const singles = h.filter(c => c.rank < 15 && count(h,c.rank) === 1 && !linked(h,c.rank));
      const opening = !prev && h.length >= 12 && !history.length && input.uses === 0 &&
        h.some(c => c.rank < 15 && count(h,c.rank) === 1);
      if (opening || urgent || (h.length >= 5 && (blocked || singles.length >= 2))) return pick();
      break;
    }
    case 22: {
      const p = foes.find(t => {
        if (t.count <= 1 || !targets.includes(t.id) || t.skillStates?.some(x => x.id === 100022)) return false;
        const last = history.slice().reverse().find(e => e.targets?.includes(t.id));
        return !last || s.history.slice(s.history.lastIndexOf(last) + 1).some(e => e.type === 'play' && e.seat === t.id);
      });
      if (p) return pick([], p.id);
      break;
    }
    case 25: {
      const ok = n => choices.some(t => t.id === n) && h.some(c => c.rank < 16 && count(h,c.rank) === n);
      if (prev?.type === 2 && ok(1) && h.some(c => c.rank > prev.rank && c.rank < 16 && count(h,c.rank) === 1))
        return pick([],undefined,1);
      if (h.length >= 5 && ok(2)) return pick([],undefined,2);
      if (h.length >= 5 && ok(1)) return pick([],undefined,1);
      break;
    }
    case 37: {
      const high = h.filter(c => c.rank >= 15).length;
      const bomb = h.some(c => count(h,c.rank) >= 4);
      const rocket = h.some(c => c.rank === 16) && h.some(c => c.rank === 17);
      if (!prev && s.rate <= 2 && h.length >= 6 && foes[0].count >= 7 &&
          (bomb && high >= 2 || rocket && high >= 3 || high >= 4)) return pick();
      break;
    }
    case 38: {
      // Swapping with the next seat brings the other player up first.
      // A landlord can move a short farmer behind the longer one.
      if (!mate) {
        const next = foes.find(p => p.id === input.next);
        const later = foes.find(p => p.id !== input.next);
        if (next && later && targets.includes(next.id) && next.count < later.count &&
            (next.count <= 5 || later.count - next.count >= 4 && h.length >= 6)) return pick([],next.id);
        break;
      }
      const lord = foes[0];
      if (input.next === lord.id && targets.includes(lord.id) &&
          (mate.count <= 3 || lord.count <= 5 || mate.count + 3 <= lord.count && h.length >= 6))
        return pick([],lord.id);
      break;
    }
    case 47: {
      const give = cards.filter(c => c.choiceGroup === '手牌' && face(c) && !c.wildSkill);
      const take = cards.filter(c => c.choiceGroup === '权' && face(c));
      let gain = 4, plan = null;
      for (const c of give) for (const p of take) {
        const rest = without(h,c);
        const score = finish([...rest,p],prev) ? 200 : value(rest,p) - cost(h,c);
        if (score > gain) { gain = score; plan = pick([c.id,p.id]); }
      }
      return plan;
    }
  }
  return null;
}

export function responseChoice(s, d, options, cancel) {
  const table = seats(s);
  if (!table) return cancel;
  const { self, mate } = table, h = s.hand, k = d.skill;
  const plays = (s.history || []).filter(e => e.type === 'play');
  const last = plays[plays.length - 1], prior = plays[plays.length - 2];
  const other = last?.seat === self.id ? prior : last;
  const actor = s.seats.find(p => p.id === other?.seat && p.id !== self.id);
  const enemy = actor && actor.role !== self.role;
  const yes = options.some(o => o.id === 1) ? {kind:'choose',id:1,label:'确认技能'} : cancel;
  if (d.mode === 'targets' && k === 44) {
    const id = lifeTarget(s,options.map(o => o.id));
    return id == null ? cancel : {kind:'target',id,label:'节命选人'};
  }
  if (d.mode === 'confirm') {
    if ([23,39,46].includes(k)) return enemy ? yes : cancel;
    if (k === 4) return actor && ((enemy && actor.count >= 6 && h.length >= 4)
      || (mate && actor.id === mate.id && actor.count >= 2 && actor.count <= 5)) ? yes : cancel;
    if (k === 27) {
      const low = h.filter(c => count(h,c.rank) === 1).sort((a,b) => a.rank-b.rank)[0];
      return low && (h.length <= 2 || !linked(h,low.rank) && low.rank < 15 || finish(without(h,low),null)) ? yes : cancel;
    }
    if (k === 29) return enemy && (actor.count <= 2 || last.count >= 4) ? yes : cancel;
    if (k === 17 || k === 26) {
      const candidates = (last?.cards || []).filter(c => face(c) && (k !== 26 || c.suit === 2));
      return candidates.length && candidates.every(c => value(h,c) >= 14 || count(h,c.rank) >= 2) ? yes : cancel;
    }
  }
  if (d.mode !== 'cards') return cancel;
  if ([15,16,17,26].includes(k) && d.fromHand) return cancel;
  const cards = (d.cards || []).filter(c => face(c) && (!d.fromHand || h.some(t => t.id === c.id)));
  const take = ids => ({kind:'cards',ids,label:'技能选牌'});
  if (k === 16) {
    if (!enemy) return cancel;
    const ids = cards.filter(c => c.rank <= 11 && !c.wildSkill).sort((a,b) => a.rank-b.rank)
      .slice(0,d.max).map(c => c.id);
    return ids.length >= d.min ? take(ids) : cancel;
  }
  if (k === 15) {
    const benefit = (hand,c) => value(hand,c) + (count(hand,c.rank) >= 2 ? 10 : 0);
    const ranked = cards.slice().sort((a,b) => benefit(h,b) - benefit(h,a));
    let score = -Infinity, picked;
    for (const a of ranked) {
      const first = benefit(h,a);
      if (d.min <= 1 && first >= 14 && first > score) { score = first; picked = [a.id]; }
      if (d.max < 2) continue;
      for (const b of ranked) {
        if (a.id === b.id) continue;
        const pair = a.rank === b.rank;
        const second = benefit([...h,a],b);
        if (!pair && (first < 14 || second < 14)) continue;
        const total = first + second + (pair ? 12 : 0);
        if (total > score) { score = total; picked = [a.id,b.id]; }
      }
    }
    return picked ? take(picked) : cancel;
  }
  if ([3,17,26].includes(k)) {
    const score = c => value(h,c) + (count(h,c.rank) >= 2 ? 10 : 0);
    const c = best(cards,score);
    if (c && (score(c) >= 14 || k === 3 || !cancel)) return take([c.id]);
    if (!cancel && (k === 3 || k === 17)) {
      const opaque = d.cards?.find(c => c.hidden && !c.disabled);
      if (opaque) return take([opaque.id]);
    }
    return cancel;
  }
  return undefined;
}
