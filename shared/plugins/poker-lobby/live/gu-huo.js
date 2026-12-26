import { GU_HUO } from '../replay/skill-states.js';
import { classify } from './model-moves.js';

const seat = n => Number.isInteger(n) && n >= 0 && n <= 2;

// 201032 carries both private choice replies and public 蛊惑 notifications.
// A real request echo, even one without an index, still belongs to the ACK path.
export function isGuHuoBroadcast(data, errCode) {
  if (errCode || data?.result_id || data?.req_msg || data?.opt_skill !== GU_HUO ||
      !Array.isArray(data.options)) return false;
  const [stage, yes, who, other] = data.options;
  if (!seat(who) || (yes !== 0 && yes !== 1)) return false;
  if (stage === 2 && !yes && data.options.length === 3) return true;
  return (stage === 1 || stage === 2) && data.options.length === 4 && seat(other) && who !== other;
}

function publicTarget(cards, type, score) {
  if (!cards?.length || cards.length > 36 || !type || !score ||
      cards.some(c => !Number.isInteger(c.id) || c.id <= 0 || c.id > 999999 || c.virtual ||
        !Number.isInteger(c.suit) || c.suit < 1 || c.suit > 5)) return null;
  const move = classify(cards.map(c => c.wild ? { ...c, as: c.wild } : c), { type, score: 0 });
  if (move?.type !== type || move.score !== score) return null;
  return { type, score, cards, signature: cards.map(c => c.id).sort((a,b) => a-b).join(',') };
}

// Keep at most the current trick. The only sources of faces are a public
// 201004 and a full public 201025 during a challenge. Neither the hidden play
// nor its later follow prompt is a source of card faces.
export function createGuHuoTracker() {
  let latest, offer, cover;
  function reset() { latest = offer = cover = null; }
  function turn(actor, previous, signature, type, score) {
    const verified = previous && previous === latest && !previous.hiddenCount && (previous.complete || previous.publicReturn) &&
      previous.signature === signature && previous.type === type && previous.score === score;
    offer = { actor, source: verified ? previous : null };
  }
  function use(actor) {
    if (offer?.actor === actor) offer.used = true;
  }
  function played(actor, play, count) {
    if (count) {
      latest = play;
      cover = null;
      if (seat(actor) && offer?.actor === actor && offer.used && play.hiddenCount === count && count <= 36) {
        const p = offer.source;
        const prior = p && publicTarget(p.publicCards, p.type, p.score);
        cover = { actor, count, prior, declines: new Set(), challenger: null, returned: 0 };
        play.guHuo = true;
      }
    }
    offer = null;
  }
  function notice([stage, yes, who, other]) {
    if (!cover) return;
    if (stage === 1) {
      if (other !== cover.actor) return;
      if (yes) {
        if (cover.declines.has(who) || (cover.challenger != null && cover.challenger !== who)) cover = null;
        else cover.challenger = who;
      } else if (cover.challenger === who) cover = null;
      else cover.declines.add(who);
    } else if (who === cover.actor) {
      if (!yes || other !== cover.challenger || !cover.open) cover = null;
      else if (!cover.confirmed && latest.hiddenCount === cover.count) {
        cover.confirmed = true;
        return { seat: who, cards: cover.open.cards, cardType: cover.open.type, score: cover.open.score };
      }
    }
  }
  function reveal(actor, cards, data) {
    if (!cover || cover.actor !== actor || cover.challenger == null) return;
    const open = cards.length === cover.count && data.card_num === cover.count &&
      publicTarget(cards, data.put_typ, data.put_score);
    if (!open || (cover.open && (cover.open.signature !== open.signature ||
        cover.open.type !== open.type || cover.open.score !== open.score))) cover = null;
    else cover.open = open;
  }
  function remove(play, count, verifiedReturn) {
    if (!cover || latest !== play) return;
    // A successful public reveal can be taken by 突袭 etc. before the
    // first follow prompt. Only the already verified, distinct IDs may
    // move. Never use the transfer to reveal an unverified covered play.
    if (!cover.confirmed || !verifiedReturn || count > play.hiddenCount) cover = null;
    else cover.returned += count;
  }
  function target(actor, play, signature, type, score) {
    if (!cover || cover.actor !== actor || latest !== play || play.hiddenCount + cover.returned !== cover.count) return null;
    const carried = cover.challenger == null && cover.declines.size === 2;
    const source = carried ? cover.prior : cover.confirmed && cover.open;
    if (!source || source.signature !== signature || source.cards.length !== cover.count ||
        source.type !== type || source.score !== score) return null;
    return { seat: actor, type, score, cards: source.cards, guHuo: carried ? 'carried' : 'revealed' };
  }
  function revealedCards(play) {
    return cover?.confirmed && latest === play ? cover.open.cards : null;
  }
  return { reset, turn, use, played, notice, reveal, remove, target, revealedCards };
}

// Only a Gu Huo play with a native pass action and no verified target.
// The verdict may have been revoked after a public reveal.
export function concealedPassKey(s) {
  const { selfSeat, challenge, adviceTurn, hand } = s;
  if (!adviceTurn?.key || adviceTurn.reference !== undefined || !s.canPass || s.phase !== 202
      || s.turnSeat !== selfSeat || !s.completeHand || s.leaving || s.ended || s.pending
      || s.trustee || s.trusteePending || s.decision || s.hintPending || s.selected?.size
      || !challenge || ![0, 1, 2].includes(challenge.seat) || challenge.seat === selfSeat
      || challenge.cards?.length !== 0 || !Number.isSafeInteger(challenge.count) || challenge.count < 1
      || challenge.count > 28 || !hand?.length || hand.length !== s.seats.find(p => p.id === selfSeat)?.count
      || !hand.every(c => !c.hidden && !c.virtual && Number.isSafeInteger(c.id) && c.id > 0 && c.rank >= 3 && c.rank <= 17)
      || new Set(hand.map(c => c.id)).size !== hand.length) return null;
  const last = s.history.slice().reverse().find(e => e.type === 'play');
  const covered = last?.hidden === true && last.cards?.length === 0;
  const unresolved = challenge.guHuo === true && last?.guHuoRevealed === true;
  if ((!covered && !unresolved) || last.seat !== challenge.seat
      || last.count !== challenge.count || s.seats.find(p => p.id === last.seat)?.generalId !== 8028) return null;
  return JSON.stringify(['concealed-pass', selfSeat, adviceTurn.key, last.seat, last.count, s.history.length,
    hand.map(c => [c.id, c.rank, c.wildSkill]), s.seats.map(p => [p.id, p.count, p.showSeat])]);
}
