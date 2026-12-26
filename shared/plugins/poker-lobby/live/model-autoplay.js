import { responseChoice } from './model-skills.js';
import { openingBid, pickOpening } from './opening-model.js';
import { classify } from './model-moves.js';

const limits = new Map([[5, 2], [13, 4], [18, 2], [21, 6], [24, 2], [29, 2], [34, 5]]);
const valid = (x, min, max) => Number.isSafeInteger(x) && x >= min && x <= max;
const moveKeys = ['type', 'rank', 'score', 'skill', 'cards', 'bluff'];
const cardKeys = ['id', 'rank', 'suit', 'as', 'virtual', 'sourceRank', 'wildSkill'];
const only = (object, keys) => Boolean(object && typeof object === 'object' && !Array.isArray(object)
  && Object.keys(object).every(key => keys.includes(key)));

// Treat the response as untrusted. Rebuild every physical card from this
// seat, then classify exactly this selection against the current public play.
// Only the whitelisted native actions below can consume the local plan.
export function checkedModelPlay(input, move) {
  if (!input?.hand?.length || !only(move, moveKeys) || !Array.isArray(move.cards)
      || move.cards.length > input.hand.length + 1 || Boolean(input.previous) !== input.canPass) return null;
  const { type, rank, score, cards, skill } = move;
  if ('bluff' in move && (move.bluff !== true || skill !== 29 || !type)) return null;
  if (type === 0) return input.canPass && score === 0 && rank === 0 && !('skill' in move)
    && !cards.length && !input.requiredCardId ? { kind: 'pass', ids: [] } : null;
  if (!cards.length || !valid(type, 1, 9999) || !valid(rank, 3, 17) || !valid(score, 1, 1000000)) return null;
  if ('skill' in move && (!limits.has(skill) || skill !== input.skill || !input.allowedSkills?.includes(skill)
    || !valid(input.uses, 0, limits.get(skill) - 1) || input.requiredCardId)) return null;
  const hand = new Map(input.hand.map(c => [c.id, c]));
  const rebuilt = [], ids = [], seen = new Set();
  let wildRank, virtualRank;
  const boost = skill === 21 ? 8 : skill === 34 ? 6 : 0;
  for (const choice of cards) {
    if (!only(choice, cardKeys) || !valid(choice.id, 1, 999999) || seen.has(choice.id)) return null;
    seen.add(choice.id);
    if ('virtual' in choice) {
      if (choice.virtual !== true || skill !== 13 || virtualRank || choice.suit !== 1 || !valid(choice.rank, 3, 14)
        || 'as' in choice || 'sourceRank' in choice || 'wildSkill' in choice) return null;
      let id = 10000 + 100 * choice.rank + 2;
      while (hand.has(id)) id++;
      if (choice.id !== id) return null;
      virtualRank = choice.rank;
      rebuilt.push({ id, rank: virtualRank, suit: 1, virtual: true });
      continue;
    }
    const card = hand.get(choice.id);
    if (!card || card.virtual || card.suit !== choice.suit || choice.wildSkill !== card.wildSkill
      || skill === 18 && card.yiji || skill === 13 && card.wildSkill) return null;
    ids.push(card.id);
    if (boost) {
      if (card.rank >= 14 || card.wildSkill || choice.sourceRank !== card.rank
        || choice.rank !== Math.min(14, card.rank + boost) || 'as' in choice) return null;
      rebuilt.push({ ...card, rank: choice.rank });
    } else {
      if (card.rank !== choice.rank || 'sourceRank' in choice) return null;
      if ('as' in choice && (skill || !card.wildSkill || !valid(choice.as, 3, 15) || cards.length === 1)) return null;
      if (card.wildSkill && cards.length > 1) wildRank = choice.as ?? card.rank;
      rebuilt.push(choice.as ? { ...card, as: choice.as } : card);
    }
  }
  if (!ids.length || input.requiredCardId && !ids.includes(input.requiredCardId)) return null;
  if (skill === 13 && (type !== 1005 || !virtualRank || ids.length !== 4)) return null;
  if (skill === 21 && type !== 1 || skill === 34 && (type !== 2 || hand.get(ids[0]).rank !== hand.get(ids[1])?.rank)) return null;
  if (skill === 24 && (input.previous?.type !== type || ![1, 2, 30, 31, 32].includes(type))) return null;
  if (skill === 29 && (input.previous?.type !== type || type >= 9000 || ids.length !== (input.previous.cards?.length ?? input.previous.size)
    || ids.length >= hand.size)) return null;
  const actual = classify(rebuilt, skill === 24 ? null : input.previous);
  if (move.bluff) {
    const p = input.previous;
    if (actual || rank !== p.rank || score !== p.score || !valid(input.previousSeat,0,2) ||
        !valid(input.seat,0,2) || !valid(input.landlord,0,2) ||
        (input.seat === input.landlord) === (input.previousSeat === input.landlord) ||
        rebuilt.some(c => c.wildSkill || c.rank > 11)) return null;
    return { kind:'skill', ids, skill, boost, bluff:true };
  }
  if (!actual || actual.type !== type || actual.rank !== rank || actual.score !== score) return null;
  return skill ? { kind: 'skill', ids, skill, boost, virtualRank } : { kind: 'play', ids, wildRank };
}

const preferred = [35, 5, 43, 13, 21, 34, 24, 27, 2, 33, 12, 46, 14, 6, 48, 40, 28];
function discardValue(card, hand) {
  if (card.wildSkill || card.rank >= 16) return 100 + card.rank;
  const group = hand.filter(c => c.rank === card.rank).length;
  return card.rank + (group >= 4 ? 60 : (group - 1) * 5);
}

// Local, deterministic choices for the native non-play dialogs. The server
// never receives these menus, and a response cannot select a dialog action.
export function openingChoice(s, learned = false, cloud = false) {
  const d = s?.decision;
  if (!d?.key || d.local || d.selected?.size || d.selectedOptions?.size || s.pending || s.ended
      || s.leaving || s.trustee || s.trusteePending || !valid(s.selfSeat, 0, 2)) return null;
  const options = d.options.filter(o => o.enabled !== false);
  if (d.kind === 'general') {
    const generals = options.filter(o => valid(o.id, 8000, 8048));
    if (learned === true) {
      const id = pickOpening(generals.map(g => g.id));
      return id && generals.length === options.length ? { kind: 'general', id, label: '自弈选将' } : null;
    }
    const choice = preferred.map(n => generals.find(o => o.id === 7999 + n)).find(Boolean) ?? generals[0];
    return choice ? { kind: 'general', id: choice.id, label: '选将' } : null;
  }
  if (d.kind === 'bid' && s.bidding?.seat === s.selfSeat && s.phase === 103) {
    if (learned === true) {
      if (!s.completeHand) return null;
      const general = s.seats?.find(p => p.id === s.selfSeat)?.generalId;
      const bid = openingBid(general, s.hand, s.bidding.grab);
      if (bid === null) return null;
      const choice = options.find(o => o.id === Number(bid));
      return choice ? { kind: 'choose', id: choice.id, label: choice.label } : null;
    }
    // The default does not raise for a multiplier.
    const high = s.hand.reduce((sum, c) => sum + (c.rank === 17 ? 3 : c.rank === 16 ? 2 : c.rank === 15 ? 1 : 0), 0);
    const call = !s.bidding.grab && s.completeHand && s.hand.length === 17 && high >= 5;
    const choice = options.find(o => o.id === Number(call));
    return choice ? { kind: 'choose', id: choice.id, label: choice.label } : null;
  }
  if (d.kind !== 'skill-choice') return null;
  const k = d.skill;
  const cancel = d.canCancel ? { kind: 'cancel', label: '跳过可选技能' } : null;
  if (cloud && s.completeHand && (d.mode === 'targets' && d.targetChoices && k === 44 ||
      d.mode === 'confirm' && [4, 17, 23, 26, 27, 29, 39, 46].includes(k) ||
      d.mode === 'cards' && [3, 15, 16, 17, 26].includes(k))) {
    return responseChoice(s, d, options, cancel);
  }
  if (d.mode === 'choices' && d.revealChoice && options.some(o => o.id === 0)) {
    return { kind: 'choose', id: 0, label: '不明牌' };
  }
  if (d.mode === 'confirm' && [4, 17, 23, 26, 27, 29, 39, 46].includes(k)) {
    if ([4, 17, 26, 29].includes(k)) return cancel;
    return options.some(o => o.id === 1) ? { kind: 'choose', id: 1, label: '确认技能' } : null;
  }
  if (d.mode === 'targets' && d.targetChoices && [12, 44, 45, 49, 100].includes(k)) {
    const self = s.seats.find(row => row.id === s.selfSeat);
    if (k === 44) return cancel;
    if (k === 100 && self?.role !== 1) return null;
    const foes = s.seats.filter(p => p.id !== s.selfSeat && options.some(o => o.id === p.id)
      && (self?.role === 1 ? p.role === 3 : p.role === 1));
    const target = foes.sort((a, b) => a.count - b.count)[0];
    return target ? { kind: 'target', id: target.id, label: k === 100 ? '强易选目标' : '选择对手' } : cancel;
  }
  if (d.mode !== 'cards' || ![2, 3, 11, 15, 16, 17, 26, 33, 37, 41, 45, 100].includes(k)) return null;
  if (k === 100 && (!d.giveFromHand || !d.fromHand || s.seats.find(p => p.id === s.selfSeat)?.role !== 1)) return null;
  if ([15, 16, 26].includes(k)) return cancel;
  if (d.fromHand && !s.completeHand) return null;
  const cards = (d.cards || []).filter(c => !c.disabled && !c.hidden && valid(c.rank, 3, 17)
    && (!d.fromHand || s.hand.some(h => h.id === c.id && h.rank === c.rank)));
  const n = d.min;
  if (!valid(n, 1, d.max)) return cancel;
  cards.sort((a, b) => d.fromHand ? discardValue(a, s.hand) - discardValue(b, s.hand) : b.rank - a.rank);
  // Mandatory remote picks can be submitted by opaque slot. Never look
  // through the mask or substitute a hidden ID for a hand card.
  if (cloud && !d.canCancel && !d.fromHand && [3,11,17,45].includes(k) && cards.length < n)
    cards.push(...(d.cards || []).filter(c => c.hidden && !c.disabled));
  if (cards.length < n) return cancel;
  const ids = cards.slice(0, n).map(c => c.id);
  if (d.giveFromHand) return k === 100 && n === 1 ? { kind: 'give-card', id: ids[0], label: '强易还牌' } : null;
  return { kind: 'cards', ids, label: '技能选牌' };
}

export function promptType(s) {
  return s.decision ? s.decision.kind === 'skill-choice' ? 'skill' : s.decision.kind : 'play';
}

// This adapter deliberately has no matching, store, chat or account actions.
// Each command uses the same selection, confirmation and send path as a
// manual action. A local skill menu may open synchronously in submit().
export function tableControls(state, transport, submit, current) {
  const read = () => current() ? state.view() : null;
  function can(kind, key) {
    return current() && transport().canAutomate(kind, key);
  }
  function send(plan, kind, key) {
    const s = read();
    if (!s || !can(kind, key) || s.pending || s.hintPending || s.selected.size || s.decision?.selected.size
        || s.decision?.selectedOptions.size || (s.decision?.key ?? s.adviceTurn?.key) !== key || promptType(s) !== kind) return false;
    const confirm = rank => {
      const menu = read()?.decision;
      return Boolean(menu && menu.key === key && menu.canConfirm && can(kind, key) && submit('confirm', rank));
    };
    if (plan.kind === 'pass') return s.canPass && submit('pass');
    if (plan.kind === 'play') {
      if (!plan.ids.every(id => state.toggleCard(id)) || !read()?.canPlay || !can(kind, key)) return false;
      if (plan.wildRank === undefined) return submit('play');
      // The first begin opens the standard wildcard picker without a send.
      if (state.begin('play') || read()?.decision?.kind !== 'wild') return false;
      return can(kind, key) && submit('choose', plan.wildRank);
    }
    if (plan.kind === 'active') {
      if (kind !== 'play' || !s.skills.some(x => x.id === plan.skill && x.enabled)
        || !submit('skill', plan.skill)) return false;
      if ([10,20,37].includes(plan.skill)) return true;
      const menu = read()?.decision;
      if (!menu?.local || menu.skill !== plan.skill || menu.key !== key || !can(kind,key)) return false;
      if (plan.option != null) return menu.mode === 'choices' && submit('choose',plan.option);
      if (!plan.ids.every(id => state.toggleChoiceCard(id))) return false;
      if (plan.target != null && (!menu.targetChoices || state.begin('choose',plan.target)
        || !read()?.decision?.selectedOptions.has(plan.target))) return false;
      return confirm();
    }
    if (plan.kind === 'skill') {
      if (!submit('skill', plan.skill)) return false;
      const menu = read()?.decision;
      if (!menu?.local || menu.skill !== plan.skill || menu.key !== key || !menu.fromHand
        || (menu.increase || 0) !== plan.boost || !plan.ids.every(id => state.toggleChoiceCard(id))) return false;
      return confirm(plan.virtualRank);
    }
    if (plan.kind === 'general') return submit('choose', plan.id) && confirm();
    if (plan.kind === 'target') {
      // Native target selection only toggles the local draft.
      if (state.begin('choose', plan.id) || !read()?.decision?.selectedOptions.has(plan.id)) return false;
      return confirm();
    }
    if (plan.kind === 'cards') return plan.ids.every(id => state.toggleChoiceCard(id)) && confirm();
    if (['cancel', 'give-card', 'choose'].includes(plan.kind)) return submit(plan.kind, plan.id);
    return false;
  }
  return {
    read, can, send,
    preview: id => current() ? transport().previewSkill?.(id) : null,
    remainingMs: key => current() ? transport().remainingMs?.(key) : 0,
  };
}
