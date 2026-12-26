import { legacyReveal } from './legacy-reveals.js';
import { legacyEvent, legacyBeforeMove, legacyAfterMove } from './legacy-moves.js';
import { reduceSkillHints } from './skill-hints.js';
import { rememberSources, pruneSources } from './source-memory.js';
import { cardFieldNames, cardPacketWrappers } from '../../shared/card-packet-fields.js';
/** Card observations are public client facts. Unknown transfers retain possibilities. */
export const REFERENCE = Object.freeze({
  version: '1.6.76',
  sha256: 'D59D7D8C4C9CE8B4FE10D45BE0EDCA652E82B5BEA101861E9665785B36A115D6',
});
export const POSITION = Object.freeze({ bottom: 0, top: 0xff00, unknown: 0xff02 });
export const ZONE_NAMES = Object.freeze({ 0: '游戏外', 1: '牌堆', 2: '弃牌', 3: '处理区', 4: '武将标记', 5: '手牌', 6: '装备', 7: '判定', 8: '技能弹窗', 9: '洗牌', 10: '交换临时区', 11: '弃牌临时区', 12: '回收区' });
const GLOBAL_ZONES = new Set([0, 1, 2, 3, 8, 9, 12]);
// HuaGuang's weapon, armour and treasure are never candidates for a hidden hand gain.
const CAILIAN = new Set([31272, 31273, 31274]);
const START_TOP_SKILLS = new Set([0xc88, 0x1b63, 0x3db, 0x3dc, 0xf3f]);
const QIEYI = 3652;
// Their packets require correlated, multi-step interpretation in the reference.
// Explicit identities remain usable; hidden identities must never be invented.
export const CONSERVATIVE_SKILLS = Object.freeze([QIEYI, 0xe45, 0xe92, 0xe93, 0xd9b, 0xda0, 0xdd7, 0x30c, 0x1b68, 0x1b69, 0xe4b]);
const CONSERVATIVE = new Set(CONSERVATIVE_SKILLS);
// Official client SkillId.ZUIFENG / OPT_SKILL_FLAG1. See docs/醉锋明牌协议核查.md.
// Other skills also use Params for choices; they are not card observations.
const ZUIFENG = 4025, OPT_SKILL_FLAG1 = 28;
const QIANGZHI_PO = 3876, OPT_SEL_CARD_HAND = 3;
const SIQI = 3543, QIAOZHI = 3544, JIELI = 3483, WENGUA = 780, YICHENG = 3440;
const TIANHOU = 3245, TIANHOU2025 = 3903, GUANXU = 987, YASHI = 988, QUANBIAN = 7011;
const MOVE_ONLY_SHOW = 21;
const ZUILUN = 818, ZHUOMING = 3912, OPT_GUANXING_MOVECARD = 12;
const YICHENG_REORDER = 29, YICHENG_ORDER_NOTICE = 9;
const ZONGXUAN_PO = 3421, OPT_SEL_ACT = 24;
const ZONGXUAN_SKILLS = new Set([452, ZONGXUAN_PO]);
const ZHENHUAN = 7180;
const GUANXING_SKILLS = new Set([35, 869]); // GuanXing and GuanXingPo
export const YUSHI = 3751;
export const CARD_JOURNAL_EVENTS = Object.freeze([
  'toolbox:snapshot', 'toolbox:gap', 'MsgGamePlayCardNtf', 'PubGsCMoveCard',
  'PubGsCUseCard', 'PubGsCUseSpell', 'MsgGameTurnNtf', 'GsCGamephaseNtf',
  'MsgGameRoundNtf', 'MsgReconnectGame', 'MsgReconnectGameHand',
  'decodeClientGetCardInfoResp', 'decodeGameDealPileTopCardList',
  'ClientHappyGetFriendHandcardRep', 'SmsgGameSetCharacter', 'GsCGuoZhanSetCharacter',
  'GsCRoleOptTargetNtf', 'CGsRoleSpellOptRep', 'SmsgGamePlayerDead',
  'MsgGameOver', 'ClientLeavetableRep', 'ClientLoginRep',
  'GsCUpdateRoleDataExNtf', 'MsgClientOperateInGameNtf',
]);
const EVENT_TYPES = new Set(CARD_JOURNAL_EVENTS);
const int = value => value === null || value === undefined || value === '' || typeof value === 'boolean'
  ? null : Number.isInteger(Number(value)) ? Number(value) : null;
const list = values => values && typeof values === 'object' && Number.isInteger(values.length) && values.length >= 0 && values.length <= 10000
  ? Array.from(values) : [];
export const cardIds = values => [...new Set(list(values).map(value => int(value?.CardId ?? value?.CardID ?? value?.cardId ?? value?.cardID ?? value?.id ?? value)).filter(value => value > 0))];
const validSeat = value => int(value) !== null && Number(value) >= 0 && Number(value) < 255;
const clone = value => JSON.parse(JSON.stringify(value));

function orderedWenguaMove(data) {
  if (Number(data.SpellID) !== WENGUA) return false;
  const from = Number(data.FromZone), to = Number(data.ToZone);
  const edge = from === 1 && to === 5 ? int(data.FromPosition) :
    to === 1 && [5, 6].includes(from) && Number(data.CardCount) === 1 ? int(data.ToPosition) : null;
  return edge === POSITION.top || edge === POSITION.bottom;
}

export function initialState() {
  return { schemaVersion: 1, sessionId: null, lastSeq: 0, active: false,
    historyComplete: false, seenHistoryComplete: false, connected: true, selfSeatId: null, currentSeatId: null,
    turn: 0, phase: null, mode: { id: null, sceneName: '', flags: [] },
    seats: {}, cards: {}, cardMeta: {}, zones: {}, deckIds: [], deckStartSeq: 0, deckRemaining: null, deckCycleCompleted: false, recentBySeat: {}, recentCurrent: null,
    discardTurn: [], skillUses: { complete: false, counts: {} }, yushiUses: { round: null, counts: null },
    pending: {}, limitations: [], moves: [], lastEvent: null };
}

export function zoneKey(kind, seat = 255, param = 0) {
  kind = int(kind) ?? 0;
  if (kind === 9) kind = 1;
  if (GLOBAL_ZONES.has(kind)) seat = 255;
  return `${kind}:${int(seat) ?? 255}${kind === 4 || kind === 8 || kind === 10 ? ':' + (int(param) ?? 0) : ''}`;
}

function zone(state, key) {
  if (!state.zones[key]) {
    const [kind, seatId, param = 0] = key.split(':').map(Number);
    state.zones[key] = { key, kind, seatId, param, count: 0, top: [], bottom: [], order: [] };
    if (kind === 5) state.zones[key].countExact = state.historyComplete;
  }
  return state.zones[key];
}

function note(state, code, detail, seq, severity = 'partial') {
  if (state.limitations.some(item => item.code === code && item.detail === detail)) return;
  state.limitations.push({ code, detail, seq, severity });
  if (state.limitations.length > 40) state.limitations.shift();
}

function card(state, id) {
  return state.cards[id] ||= { id, locations: ['?'], tags: [], lastSeq: 0, seen: false };
}

export function wasSeen(state, id) {
  const item = state.cards[id];
  if (typeof item?.seen === 'boolean') return item.seen;
  // Older installed packages did not retain an observation flag. Recover
  // confirmed facts, while the table explicitly marks that history partial.
  return Boolean(item?.tags?.length || item?.locations?.length === 1 && !['?', zoneKey(1)].includes(item.locations[0]) ||
    Object.values(state.recentBySeat).includes(id) || state.discardTurn.includes(id) ||
    state.zones[zoneKey(1)]?.top?.includes(id) || state.zones[zoneKey(1)]?.bottom?.includes(id));
}

// Whole-game sightings still matter for hand inference after a reshuffle.
export function seenInCycle(state, id) {
  return !state.cards[id]?.reshuffled && wasSeen(state, id);
}

function locate(state, id, key, seq, tag, observed = true) {
  const seen = wasSeen(state, id);
  const item = card(state, id);
  item.seen = seen || observed;
  if (observed && item.reshuffled) delete item.reshuffled;
  item.locations = [key];
  item.lastSeq = seq;
  if (tag && !item.tags.includes(tag)) item.tags = [...item.tags, tag].slice(-5);
}

function forget(state, reason, seq) {
  state.skillUses = { complete: false, counts: {} };
  state.yushiUses = { round: state.yushiUses?.round ?? null, counts: null };
  state.historyComplete = false;
  state.seenHistoryComplete = false;
  for (const item of Object.values(state.cards)) item.locations = ['?'];
  state.zones = {};
  state.pending = {};
  state.discardTurn = [];
  state.recentBySeat = {};
  state.recentCurrent = null;
  state.deckRemaining = null;
  state.deckCycleCompleted = false;
  note(state, 'history-gap', reason, seq);
}

function flags(state) {
  const result = [];
  if (state.deckIds.includes(0x47e) || /GuoZhan|CountryWar/.test(state.mode.sceneName)) result.push('guozhan');
  if (state.deckIds.includes(0x32cd) || /Ddz|DouDiZhu/.test(state.mode.sceneName)) result.push('ddz');
  if (state.deckIds.includes(0x4e84) || /RogueLikeGame|ShanHe/.test(state.mode.sceneName)) result.push('shanhetu');
  if (state.mode.sceneName === 'RogueLike1v1Scene') result.push('single-rider');
  if (state.mode.sceneName === 'SWJGScene') result.push('swjg');
  state.mode.flags = result;
}

function reveal(state, ids, key, seq, count, authoritative = false) {
  const target = zone(state, key);
  if (authoritative && count === ids.length) {
    for (const item of Object.values(state.cards)) {
      if (item.locations.includes(key) && !ids.includes(item.id)) {
        item.locations = item.locations.filter(location => location !== key);
        if (!item.locations.length) item.locations = ['?'];
      }
    }
    target.order = ids.slice();
  }
  for (const id of ids) locate(state, id, key, seq);
  if (Number.isInteger(count) && count >= ids.length) {
    target.count = count;
    if (target.kind === 5) target.countExact = true;
  } else if (ids.length > target.count) {
    target.count = ids.length;
    if (target.kind === 5) target.countExact = false;
  }
  target.order = [...new Set([...target.order, ...ids])];
}

function snapshot(state, data, seq) {
  state.cardMeta ||= {};
  const deck = data.cardMeta && new Set(state.deckIds);
  for (const [id, value] of Object.entries(data.cardMeta || {}).slice(0, 2048)) {
    if (!deck.has(Number(id)) || !value || typeof value !== 'object') continue;
    if (Number.isInteger(value.suit) && value.suit >= 1 && value.suit <= 4 && Number.isInteger(value.number) && value.number >= 1 && value.number <= 13)
      state.cardMeta[id] = { suit: value.suit, number: value.number, type: Number.isInteger(value.type) ? value.type : 0 };
  }
  if (typeof data.inGame === 'boolean') state.active = data.inGame;
  if (validSeat(data.selfSeatId)) state.selfSeatId = Number(data.selfSeatId);
  state.mode.id = data.modeId ?? state.mode.id;
  state.mode.sceneName = data.sceneName || state.mode.sceneName;
  if (int(data.deckRemaining) !== null && Number(data.deckRemaining) >= 0) state.deckRemaining = Number(data.deckRemaining);
  const emptySeats = new Set(list(data.emptySeatIds).filter(validSeat).map(Number));
  for (const seatId of emptySeats) {
    if (!validSeat(seatId)) continue;
    delete state.seats[seatId];
    const keys = new Set(Object.values(state.zones).filter(value => value.seatId === seatId).map(value => value.key));
    if (!keys.size) continue;
    for (const key of keys) delete state.zones[key];
    for (const item of Object.values(state.cards)) {
      if (item.locations.some(key => keys.has(key))) item.locations = [...new Set(item.locations.map(key => keys.has(key) ? '?' : key))];
    }
  }
  let selfCount = null;
  for (const source of data.seats || []) {
    const seatId = int(source.seatId ?? source.index ?? source.Index);
    if (!validSeat(seatId)) continue;
    state.seats[seatId] = { ...state.seats[seatId], seatId,
      viewId: source.viewId ?? source.fixedViewId ?? state.seats[seatId]?.viewId,
      position: source.position === undefined ? state.seats[seatId]?.position : int(source.position) > 0 && int(source.position) <= 255 ? int(source.position) : null,
      name: String(source.name ?? source.nickname ?? ''),
      dead: typeof source.dead === 'boolean' ? source.dead : state.seats[seatId]?.dead };
    const visible = source.knownHandCardIds ?? source.handShowCardIDs ?? source.HandShowCardIDs ?? [];
    const own = seatId === state.selfSeatId ? source.handCardIds ?? source.handCards : undefined;
    const count = int(source.handCount);
    if (seatId === state.selfSeatId) selfCount = count;
    // The public count can reach zero before the shown card cache clears.
    const ids = count === 0 && own == null ? [] : cardIds(own ?? visible);
    reveal(state, ids, zoneKey(5, seatId), seq, count, count === 0 || Array.isArray(own));
  }
  if (validSeat(state.selfSeatId) && data.handCardIds) {
    const ids = cardIds(data.handCardIds);
    // The seat count can already include an entire batch while the list of
    // rendered cards is still filling in. The top-level copy is no more
    // authoritative than the same partial list on the seat.
    reveal(state, ids, zoneKey(5, state.selfSeatId), seq, Math.max(ids.length, selfCount ?? 0), true);
  }
  flags(state);
}

function recent(state, seatId, ids, observed = true) {
  if (!validSeat(seatId) || !ids.length) return;
  if (observed) for (const id of ids) {
    const item = card(state, id);
    item.seen = true;
    if (item.reshuffled) delete item.reshuffled;
  }
  state.recentBySeat[seatId] = ids.at(-1);
  if (Number(seatId) === state.currentSeatId) state.recentCurrent = ids.at(-1);
}

function startTurn(state, seatId, turn) {
  state.skillUses = { complete: true, counts: {} };
  if (validSeat(seatId)) state.currentSeatId = Number(seatId);
  state.turn = Number.isFinite(Number(turn)) ? Number(turn) : state.turn + 1;
  state.discardTurn = [];
  state.recentCurrent = null;
  delete state.pending.siqiWindow;
  delete state.pending.zuilun;
  delete state.pending.yicheng;
  delete state.pending.zongxuan;
  for (const key of Object.keys(state.pending)) if (key.startsWith('legacyExchange:') || key.startsWith('legacyCandidates:') || key === 'legacyYingshi') delete state.pending[key];
}

const validPileIds = ids => Array.isArray(ids) && ids.length > 0 &&
  ids.every(id => Number.isInteger(id) && id > 0 && id < 0xffff) && new Set(ids).size === ids.length;

function observePilePrefix(state, pile, side, ids, seq) {
  for (const id of ids) locate(state, id, pile.key, seq);
  // Looking does not consume the prefix or shift the positions behind it.
  pile[side] = [...ids, ...pile[side].slice(ids.length).map(id => ids.includes(id) ? null : id)];
  pile.count = Math.max(pile.count, ids.length);
  const other = side === 'top' ? 'bottom' : 'top';
  pile[other] = pile[other].map((id, i) => {
    const pos = ids.indexOf(id);
    return pos < 0 || pile.count - 1 - i === pos ? id : null;
  });
}

function trackSiqiWindow(state, from, to, count, actor, entering) {
  const window = state.pending.siqiWindow;
  if (window && from === window.zone) {
    window.count -= count;
    if (window.count <= 0) delete state.pending.siqiWindow;
  }
  if (entering) {
    const prior = window?.zone === to && window.actor === actor ? window.count : 0;
    state.pending.siqiWindow = { zone: to, actor, count: prior + count };
  } else if (window?.zone === to) delete state.pending.siqiWindow;
}

const yichengDisplayZone = kind => kind === 3 || kind === 8 || kind === 10;
const yichengIds = values => validPileIds(values) && values.length <= 200;
function canLocate(state, id, key) {
  const locations = state.cards[id]?.locations;
  return !locations || locations.includes(key) || locations.includes('?');
}

export function yichengDisplayCards(state) {
  const window = state.pending.yicheng;
  if (!window?.zone) return [];
  return (window.shown ?? []).filter(id => {
    const locations = state.cards[id]?.locations;
    return locations?.length === 1 && locations[0] === window.zone && wasSeen(state, id);
  });
}

function recordYichengPrompt(state, data, seq) {
  const actor = int(data.SrcSeatID) ?? int(data.SeatID), type = int(data.Type);
  if (!validSeat(actor) || ![OPT_SKILL_FLAG1, YICHENG_REORDER].includes(type)) return;
  const previous = state.pending.yicheng;
  const window = previous?.actor === actor ? previous : null;
  const shown = yichengIds(data.Params) ? data.Params.slice() : [];
  // In the second window Params describes the exchanged display row, even
  // though it is still labeled as the deck top. Keep it out of the live pile.
  if (type === YICHENG_REORDER) {
    const display = shown.length ? shown : window?.placement ?? window?.shown ?? [];
    state.pending.yicheng = { ...window, actor, type, shown: display, placement: [] };
    if (window?.zone && shown.length && shown.length === window.count && shown.every(id => canLocate(state, id, window.zone))) {
      reveal(state, shown, window.zone, seq);
    }
    return;
  }
  if (!shown.length) return;
  if (window?.zone && window.type !== YICHENG_REORDER) {
    if (window.count !== shown.length || !shown.every(id => canLocate(state, id, window.zone))) return;
    reveal(state, shown, window.zone, seq);
    window.shown = shown;
    return;
  }
  const pile = zone(state, zoneKey(1));
  if (!shown.every(id => canLocate(state, id, pile.key))) return;
  observePilePrefix(state, pile, 'top', shown, seq);
  state.pending.yicheng = { actor, type, shown };
}

function recordYichengPlacement(state, data) {
  const window = state.pending.yicheng;
  if (!window || int(data.Type) !== 0 || int(data.MsgID) !== YICHENG_ORDER_NOTICE || int(data.SeatID) !== window.actor) return;
  const values = data.MData;
  if (!yichengIds(values)) {
    delete window.placement;
    return;
  }
  if (window.type === YICHENG_REORDER) {
    if (!values.some(id => window.shown.includes(id))) window.placement = values.slice();
  } else if (values.length === window.shown?.length) window.placement = values.slice();
}

function yichengReturnOrder(state, source, actor, count, supplied) {
  const window = state.pending.yicheng;
  if (!window || window.actor !== actor) return [];
  const fromHand = source.kind === 5;
  if (fromHand ? source.seatId !== actor || window.type !== YICHENG_REORDER : window.zone !== source.key) return [];
  const shown = window.type === YICHENG_REORDER ? window.shown : window.placement ?? window.shown;
  const order = fromHand ? window.placement : shown;
  if (order?.length !== count) return [];
  if (supplied.length === count) return order.every(id => supplied.includes(id)) ? order : [];
  // A full-hand return can reveal the identities in the broadcast. For the
  // display row, require that the recorded cards are still in that zone.
  const matchesSource = fromHand ? order.every(id => canLocate(state, id, source.key)) :
    order.every(id => state.cards[id]?.locations?.length === 1 && state.cards[id].locations[0] === source.key);
  return matchesSource ? order : [];
}

const zuilunDisplayZone = kind => kind === 3 || kind === 8;

function recordZuilunPrompt(state, data, seq) {
  if (int(data.Type) !== 29) return;
  const actor = validSeat(data.SrcSeatID) ? int(data.SrcSeatID) : int(data.SeatID);
  const take = int(data.Param);
  if (!validSeat(actor) || actor !== state.selfSeatId || take === null || take < 0 || take > 3) return;
  const previous = state.pending.zuilun;
  if (previous?.zone && previous.actor !== actor) return;
  const window = state.pending.zuilun = previous?.actor === actor ? previous : { actor };
  window.take = take;
  const shown = data.Params;
  if (!validPileIds(shown) || shown.length > 3 || shown.length < take || window.grid) return;
  if (!window.zone) window.preview = shown.slice();
  else if (window.count === shown.length && shown.every(id => canLocate(state, id, window.zone))) {
    reveal(state, shown, window.zone, seq);
    window.grid = [...shown, ...Array(shown.length).fill(null)];
  }
}

function recordZuilunDrag(state, data) {
  const window = state.pending.zuilun;
  const skill = int(data.SpellID), values = data.Datas;
  if (!window?.grid || window.closed || window.actor !== int(data.SeatID) || int(data.Type) !== OPT_GUANXING_MOVECARD ||
      (skill !== ZUILUN && !(skill === 0 && window.actor === state.selfSeatId && window.take !== undefined))) return;
  if (values?.length === 1 && values[0] === 0) { window.closed = true; return; }
  const [from, to, index] = values || [], { grid, count } = window;
  if (values?.length !== 3 || ![from, to, index].every(Number.isInteger) || !grid[from] || to < 0 ||
      to >= count + (window.take ?? count) || index < 0 || index >= count) {
    delete window.grid;
    return;
  }
  const moved = grid[from], destination = grid[to];
  grid[from] = destination;
  if (!destination && (from < count) !== (to < count)) {
    const end = from < count ? count : grid.length;
    for (let i = from; i < end - 1; i++) grid[i] = grid[i + 1];
    grid[end - 1] = null;
  }
  grid[to] = moved;
}

function zuilunResult(state, source, target, actor, count, supplied) {
  const window = state.pending.zuilun;
  if (!window?.closed || !window.grid || window.actor !== actor || window.zone !== source.key) return [];
  const top = window.grid.slice(0, window.count).filter(Boolean);
  const hand = window.grid.slice(window.count).filter(Boolean);
  if (window.take !== undefined && hand.length !== window.take) return [];
  const chosen = target.kind === 1 ? top : hand;
  if (chosen.length !== count || !supplied.every(id => chosen.includes(id))) return [];
  const stillAvailable = chosen.every(id => {
    const locations = state.cards[id]?.locations;
    return locations?.length === 1 && locations[0] === source.key;
  });
  return stillAvailable ? chosen : [];
}

function recordZongxuanCandidates(state, skill, actor, ids, seq) {
  if (!validSeat(actor)) return;
  delete state.pending.zongxuan;
  if (!validPileIds(ids) || ids.length > 200) return;
  const discard = zoneKey(2);
  if (!ids.every(id => canLocate(state, id, discard))) return;
  reveal(state, ids, discard, seq);
  state.pending.zongxuan = { skill, actor, ids: ids.slice() };
}

function removeOrder(source, ids, count, position, namedDeparture) {
  const set = new Set(ids);
  source.order = source.order.filter(id => !set.has(id));
  if (source.kind !== 1) return;
  if (position === POSITION.top) {
    source.top = source.top.slice(count);
    source.bottom = source.bottom.slice(0, source.count).filter(id => !set.has(id));
  } else if (position === POSITION.bottom) {
    source.bottom = source.bottom.slice(count);
    source.top = source.top.slice(0, source.count).filter(id => !set.has(id));
  } else if (namedDeparture) {
    // A selected named card can leave from inside the revealed block. Keep
    // other known cards in place. A masked slot might have held a departed ID.
    for (const side of ['top', 'bottom']) {
      let prefix = source[side];
      const hole = prefix.indexOf(null);
      if (hole >= 0 && ids.some(id => !prefix.includes(id))) prefix = prefix.slice(0, hole);
      source[side] = prefix.filter(id => !set.has(id)).slice(0, source.count);
    }
  } else {
    // An unknown position can invalidate any remembered prefix.
    source.top = [];
    source.bottom = [];
  }
}

function addOrder(target, ids, count, position, pileOrder = ids) {
  target.order = [...target.order.filter(id => !ids.includes(id)), ...ids];
  if (target.kind !== 1) return;
  const entries = Array.from({ length: count }, (_, index) => pileOrder[index] ?? null);
  if (position === POSITION.top) target.top = [...entries, ...target.top.filter(id => !ids.includes(id))];
  else if (position === POSITION.bottom) target.bottom = [...entries, ...target.bottom.filter(id => !ids.includes(id))];
  else { target.top = []; target.bottom = []; }
  // Prefixes cannot outlive the number of cards remaining in the pile.
  target.top = target.top.slice(0, target.count);
  target.bottom = target.bottom.slice(0, target.count);
}

function inferIds(state, payload, source, count, position, wholeZone, conservative) {
  const skill = Number(payload.SpellID) || 0;
  let correlated = null;
  const consume = key => { const value = state.pending[key]; delete state.pending[key]; return value; };
  if ([0x122, 0xbf9].includes(skill) && Number(payload.MoveType) === 15 &&
      (source.kind === 5 || skill === 0x122 && source.kind === 6) && Number(payload.ToZone) === 4 &&
      Number(payload.ToZoneParam) === skill && validSeat(payload.FromID) && Number(payload.ToID) === Number(payload.FromID)) {
    correlated = consume(`known:${skill}:${payload.FromID}`);
  }
  if ([0xc55, 0xd6a].includes(skill) && source.kind === 2 && Number(payload.ToZone) === 5) {
    correlated = consume(`gain:${skill}:${payload.ToID}`);
  }
  if ([0xea6, 0xea9].includes(skill) && source.kind === 2 && Number(payload.ToZone) === 1 &&
      Number(payload.ToPosition) === POSITION.top && Number(payload.MoveType) === 15) {
    correlated = consume(`return:${skill}:${payload.SrcSeatID}`);
  }
  if (source.kind === 5 && !(Number(payload.ToZone) === 5 && Number(payload.ToID) === Number(payload.FromID))) {
    const shown = consume(`zexing:${payload.FromID}`);
    if (skill === 0xf0e && Number(payload.MoveType) === 18 && Number(payload.ToZone) === 5 && count === 1 && shown?.turn === state.turn) correlated = [shown.id];
  }
  if (conservative) return [];
  if (correlated?.length === count) return correlated;
  if (ZONGXUAN_SKILLS.has(skill) && source.kind === 2 && Number(payload.ToZone) === 1) {
    const window = state.pending.zongxuan;
    const observed = cardIds(payload.CardIDs).filter(id => id < 0xffff);
    if (window?.skill === skill && window.actor === int(payload.SrcSeatID) && window.ids.length === count &&
        observed.every(id => window.ids.includes(id)) &&
        window.ids.every(id => state.cards[id]?.locations?.length === 1 && state.cards[id].locations[0] === source.key)) {
      return window.ids.slice();
    }
  }
  if (skill === 0xdb7 && source.kind === 2 && Number(payload.ToZone) === 5 && state.pending.gainedDiscard?.length === count) {
    const ids = state.pending.gainedDiscard;
    delete state.pending.gainedDiscard;
    return ids;
  }
  if (source.kind === 1) {
    const ordered = position === POSITION.top ? source.top : position === POSITION.bottom ? source.bottom : [];
    const prefix = ordered.slice(0, count);
    if (prefix.length === count && prefix.every(id => id > 0)) return prefix;
  }
  // Skill-window and exchange zones have no semantic order; never turn their
  // object insertion order into an ordered placement elsewhere.
  if (wholeZone && (count === 1 || source.kind !== 8 && source.kind !== 10)) {
    const known = Object.values(state.cards).filter(item => item.locations.length === 1 && item.locations[0] === source.key).map(item => item.id);
    if (known.length === count) return known;
  }
  return [];
}

function confirmQiaozhiGain(state, source, actor, discarded, seq) {
  const gain = state.moves.at(-1);
  const hand = zoneKey(5, actor);
  if (!validSeat(actor) || source.count !== 1 || source.order.length !== 2 || !source.order.includes(discarded) ||
      gain?.skill !== QIAOZHI || gain.from !== source.key || gain.to !== hand || gain.count !== 1 || gain.ids.length) return;
  // Both face-up cards left the same selection window, one for hand and one for discard.
  const shown = source.order.map(id => state.cards[id]);
  if (!shown.every(item => item?.seen && item.locations.length === 2 &&
      item.locations.includes(source.key) && item.locations.includes(hand))) return;
  const gained = shown.find(item => item.id !== discarded).id;
  locate(state, gained, hand, seq, ZONE_NAMES[source.kind]);
  addOrder(state.zones[hand], [gained], 1, POSITION.unknown);
  source.order = source.order.filter(id => id !== gained);
  gain.ids = [gained];
}

function move(state, data, seq) {
  const count = int(data.CardCount);
  if (count === null || count < 0 || count > 2000) {
    note(state, 'invalid-move', '移牌数量无效，已忽略该事件', seq);
    return;
  }
  if (!count || Number(data.MoveType) === 0 || Number(data.ToZone) === 11) return;
  if (int(data.FromZone) === null || int(data.ToZone) === null) {
    forget(state, '移牌缺少牌区，需重新确认明牌', seq);
    return;
  }
  const from = zoneKey(data.FromZone, data.FromID, data.FromZoneParam);
  const to = zoneKey(data.ToZone, data.ToID, data.ToZoneParam);
  const source = zone(state, from), target = zone(state, to);
  const skill = Number(data.SpellID) || 0, moveType = int(data.MoveType);
  // A display destination does not move a hand card in Mode_Only_Show.
  if (source.kind === 5 && moveType === MOVE_ONLY_SHOW && skill === 83) {
    if (validSeat(source.seatId) && count === 1 && data.CardIDs?.length === 1 && validPileIds(data.CardIDs)) {
      reveal(state, data.CardIDs, from, seq);
      (state.origins ||= {})[data.CardIDs[0]] = { at: from, holder: source.seatId, skill, shown: true };
    }
    return;
  }
  const zuilunLift = skill === ZUILUN && source.kind === 1 && zuilunDisplayZone(target.kind) && count <= 3;
  const zuilunReturn = skill === ZUILUN && zuilunDisplayZone(source.kind) && target.kind === 1;
  const zuilunTake = skill === ZUILUN && zuilunDisplayZone(source.kind) && target.kind === 5 && target.seatId === int(data.SrcSeatID);
  const siqiPublicDiscard = target.kind === 2 &&
    (source.key === state.pending.siqiWindow?.zone || skill === SIQI && [3, 8].includes(source.kind));
  const zongxuan = ZONGXUAN_SKILLS.has(skill) && source.kind === 2;
  const zongxuanReturn = zongxuan && target.kind === 1;
  const zhenhuanReturn = skill === ZHENHUAN && target.kind === 1 && [2, 3, 8, 10].includes(source.kind);
  if ((zongxuanReturn || zhenhuanReturn) && moveType === 21) return; // Mode_Only_Show
  const qieyi = skill === QIEYI;
  // Qieyi uses the native display-only move to show the top two, then one at a
  // time. The packet can use zero as the position even though the skill says top.
  if (qieyi && source.kind === 1 && (moveType === 21 || from === to && moveType === 6)) {
    const ids = data.CardIDs;
    if (count <= 2 && validPileIds(ids) && ids.length === count) observePilePrefix(state, source, 'top', ids, seq);
    return;
  }
  const qieyiTopTake = qieyi && source.kind === 1 && count === 1 && (target.kind === 3 ||
    target.kind === 5 && target.seatId === int(data.SrcSeatID) && [8, 15, 18].includes(moveType));
  const qieyiTopReturn = qieyi && [5, 6].includes(source.kind) && source.seatId === int(data.SrcSeatID) &&
    target.kind === 1 && count === 1;
  const exchangePileShow = source.kind === 1 && (moveType === MOVE_ONLY_SHOW && [YICHENG, GUANXU].includes(skill) ||
    skill === YICHENG && from === to && moveType === 6);
  if (exchangePileShow || zuilunLift && moveType === MOVE_ONLY_SHOW) {
    // The native client keeps the pile size for Mode_Only_Show even when ToZone names a display area.
    const ids = data.CardIDs;
    if (count <= 200 && validPileIds(ids) && ids.length === count && ids.every(id => canLocate(state, id, from))) {
      if (skill === YICHENG || skill === ZUILUN) observePilePrefix(state, source, 'top', ids, seq);
      else reveal(state, ids, from, seq); // GuanXu's ordered row comes from the selection prompt.
    }
    return;
  }
  if (state.deckRemaining !== null && from !== to) {
    if (source.kind === 1) state.deckRemaining = Math.max(0, state.deckRemaining - count);
    if (target.kind === 1) state.deckRemaining += count;
  }
  let position = int(data.FromPosition) ?? POSITION.unknown;
  let destination = int(data.ToPosition) ?? POSITION.unknown;
  let supplied = cardIds(data.CardIDs);
  const legacy = legacyBeforeMove(state, data, seq, legacyHelpers);
  if (legacy.position !== undefined) position = legacy.position;
  if (legacy.destination !== undefined) destination = legacy.destination;
  // Both skills specify the top. The native decoder can default a missing position to zero.
  if (zongxuanReturn || zhenhuanReturn || zuilunReturn) destination = POSITION.top;
  if (legacy.hiddenCreation) supplied = [];
  if (zongxuan && !validPileIds(supplied)) supplied = [];
  if (skill === QIAOZHI && !validPileIds(data.CardIDs)) supplied = [];
  if (skill === ZUILUN || skill === ZHUOMING) supplied = supplied.filter(id => id < 0xffff);
  if (skill === SIQI || siqiPublicDiscard) supplied = supplied.filter(id => id < 0xffff);
  if (zhenhuanReturn && !validPileIds(data.CardIDs)) supplied = [];
  if (qieyiTopTake || qieyiTopReturn) {
    if (!validPileIds(data.CardIDs)) supplied = [];
    if (qieyiTopTake) position = POSITION.top;
    else destination = POSITION.top;
  }
  if (skill === 0x2c9 && Number(data.MoveType) === 0x15 && Array.isArray(data.CardIDs) && count === data.CardIDs.length - 2) {
    const raw = data.CardIDs.slice(1);
    raw.splice(Number(data.CardIDs[0]), 1);
    supplied = cardIds(raw);
  }
  if (supplied.length > count || supplied.length && supplied.length < count && !siqiPublicDiscard) {
    note(state, 'partial-card-ids', '移牌数量与公开牌号不一致，按未知移动记录', seq);
    supplied = [];
  }
  const side = skill === SIQI ? 'bottom' : [QIAOZHI, YICHENG, TIANHOU, ZUILUN].includes(skill) ? 'top' : null;
  const yichengLift = skill === YICHENG && source.kind === 1 && yichengDisplayZone(target.kind) && count <= 200;
  if (yichengLift && !yichengIds(data.CardIDs)) supplied = [];
  const showFromPile = yichengLift || zuilunLift || side && source.kind === 1 && count <= (skill === SIQI ? 3 : 2) &&
    (target.kind === 8 || target.kind === 3 && (moveType === 6 || moveType === 15 && count > 1));
  if (side && from === to && source.kind === 1 && (moveType === 6 || moveType === 21 || skill === TIANHOU && count === 1)) {
    if (supplied.length === count && validPileIds(data.CardIDs)) {
      if (position === POSITION.unknown || position === POSITION[side] || skill === TIANHOU || skill === ZUILUN) observePilePrefix(state, source, side, supplied, seq);
      else reveal(state, supplied, from, seq);
    }
    return;
  }
  if (yichengLift || zuilunLift) position = POSITION.top;
  else if (showFromPile && position === POSITION.unknown) position = POSITION[side];
  if (skill === ZHUOMING && source.kind === 1 && target.kind === 5 && moveType === 1) position = POSITION.top;
  if (zuilunLift && !supplied.length) {
    const preview = state.pending.zuilun;
    if (!preview?.zone && preview?.actor === int(data.SrcSeatID) && preview.preview?.length === count &&
        preview.preview.every(id => canLocate(state, id, from))) observePilePrefix(state, source, 'top', preview.preview, seq);
  }
  const siqiDeal = skill === SIQI && source.kind === 1 && target.kind === 5 && moveType === 1;
  if (siqiDeal && position === POSITION.unknown) position = POSITION.top;
  const siqiDiscard = skill === SIQI && source.kind === 2 && target.kind === 1;
  if (siqiDiscard && destination === POSITION.unknown) destination = POSITION.bottom;
  const siqiBatchReturn = skill === SIQI && source.kind !== 1 && target.kind === 1 && destination === POSITION.bottom && count > 1;
  const yichengReturn = skill === YICHENG && target.kind === 1 && (source.kind === 5 || yichengDisplayZone(source.kind));
  if (yichengReturn) destination = POSITION.top;
  if (source.kind === 1 && position === POSITION.unknown) {
    if (START_TOP_SKILLS.has(skill) || Number(data.MoveType) === 13 && count === 1 || skill === 0x31b && target.kind === 4 && count === 1) position = POSITION.top;
    if (skill === 0xec0 && target.kind === 10 && count === 3 || skill === 0xc1d && target.kind === 5 && count === 1) position = POSITION.bottom;
    if ([0x1b68, 0x1b69].includes(skill) && !state.mode.flags.includes('guozhan') && target.kind === 5 && count === 1) position = POSITION.top;
  }
  const orderedSiqi = skill === SIQI && (source.kind === 1 && position === POSITION.bottom ||
    siqiDeal && position === POSITION.top && validSeat(data.SrcSeatID) && int(data.SrcSeatID) === target.seatId ||
    target.kind === 1 && destination === POSITION.bottom && count === 1 || siqiBatchReturn);
  const orderedJieliMove = skill === JIELI && (
    source.kind === 1 && target.kind === 10 && position === POSITION.top ||
    source.kind === 10 && target.kind === 1 && destination === POSITION.top
  );
  const conservative = CONSERVATIVE.has(skill) && !orderedSiqi && !siqiPublicDiscard && !orderedWenguaMove(data) && !orderedJieliMove && !qieyiTopTake && !qieyiTopReturn;
  if (conservative && !supplied.length && !legacy.ids?.length) {
    note(state, `skill:${skill}`, `技能 ${skill} 的隐藏移牌仅保留可能归属`, seq);
    // A top deal with an unconfirmed recipient still leaves the bottom intact.
    if (!(siqiDeal && position === POSITION.top)) {
      source.top = []; source.bottom = [];
      destination = POSITION.unknown;
    }
  }
  if (target.kind === 1 && destination === POSITION.top && supplied.some(id => id === 0x1130 || id === 0x1131)) destination = POSITION.unknown;
  if (from === to && !(source.kind === 1 && position !== destination)) {
    if (skill === 0xf0e && source.kind === 5 && Number(data.MoveType) === 21) {
      delete state.pending[`zexing:${data.FromID}`];
      if (count === 1 && supplied.length === 1) state.pending[`zexing:${data.FromID}`] = { id: supplied[0], turn: state.turn };
    }
    if (zongxuan && int(data.FromID) === int(data.ToID)) {
      const candidates = supplied.length === count && validPileIds(data.CardIDs) ? supplied : [];
      recordZongxuanCandidates(state, skill, int(data.SrcSeatID), candidates, seq);
    } else if (supplied.length && !legacy.suppressReveal) reveal(state, supplied, from, seq);
    if (Number(data.MoveType) === 24 && source.kind === 5 && supplied.length === count) {
      for (const item of Object.values(state.cards)) {
        if (item.locations.includes(from) && !supplied.includes(item.id)) {
          item.locations = item.locations.filter(location => location !== from);
          if (!item.locations.length) item.locations = ['?'];
        }
      }
      source.count = count;
      source.countExact = true;
    }
    legacyAfterMove(state, data, seq, legacy.suppressReveal ? [] : supplied, legacyHelpers);
    return;
  }
  const fullShuffle = Number(data.ToZone) === 9 ||
    (target.kind === 1 && moveType === 255 && !skill && count === source.count);
  if (fullShuffle && source.kind === 2 && !zhenhuanReturn && !zongxuanReturn) {
    if (count !== source.count) state.seenHistoryComplete = false;
    for (const item of Object.values(state.cards)) {
      if (!item.locations.includes(from)) continue;
      if (item.locations.length !== 1) state.seenHistoryComplete = false;
      item.reshuffled = true;
      item.locations = [...new Set(item.locations.map(key => key === from ? to : key))];
    }
    target.count += count;
    source.count = 0; source.order = [];
    target.top = []; target.bottom = []; target.order = [];
    state.discardTurn = [];
    delete state.pending.zongxuan;
    delete state.pending.gainedDiscard;
    delete state.pending.legacyYingshi;
    return;
  }
  const previousCount = source.count;
  // ZONE_INVALID and ZONE_END are endpoints, not finite piles. Cards previously
  // removed there say nothing about the identity of a newly created card.
  const outside = source.kind === 0 || source.kind === 12;
  const wholeZone = !outside && previousCount === count && (source.kind !== 5 || (source.countExact ?? state.historyComplete));
  const actor = int(data.SrcSeatID);
  const yichengTopReturn = yichengReturn && destination === POSITION.top;
  const returnOrder = yichengTopReturn ? yichengReturnOrder(state, source, actor, count, supplied) :
    zuilunReturn || zuilunTake ? zuilunResult(state, source, target, actor, count, supplied) : [];
  // Membership in a zone does not establish the placement order of a hidden batch.
  const unorderedReturn = siqiBatchReturn || (yichengTopReturn || zuilunReturn) && count > 1;
  let discardIds = supplied;
  if (siqiPublicDiscard && wholeZone && supplied.length < count) {
    // All remaining face-up cards leave this zone, even when the packet omits their IDs.
    const confirmed = source.order.filter(id => {
      const item = state.cards[id];
      return item?.seen && item.locations.length === 1 && item.locations[0] === from;
    });
    const merged = [...new Set([...confirmed, ...supplied])];
    if (merged.length <= count) discardIds = merged;
  }
  const hiddenGain = target.kind === 5 && supplied.length !== count;
  let ids = returnOrder.length ? returnOrder : discardIds.length === count ? discardIds : [];
  if (!ids.length && !outside && !legacy.hiddenCreation) {
    ids = legacy.ids?.length === count ? legacy.ids :
      inferIds(state, data, source, count, position, wholeZone, conservative || unorderedReturn || siqiPublicDiscard);
    if (hiddenGain && ids.some(id => CAILIAN.has(id))) ids = [];
  }
  if (siqiPublicDiscard && ids.length !== count) note(state, 'partial-card-ids', '思泣弃牌仅记录已确认的牌号', seq);
  // Even a partially known prefix establishes where its known cards went.
  // Keep moves.ids empty unless the entire transfer was identified.
  const lifted = !ids.length && showFromPile && position === POSITION[side] ? source[side].slice(0, count).filter(id => id > 0) : [];
  const known = ids.length === count ? ids : siqiPublicDiscard ? discardIds : lifted;
  if (previousCount < count && !outside) {
    if (source.kind === 5) source.countExact = false;
    state.historyComplete = false;
    state.deckRemaining = null;
    note(state, 'zone-underflow', '记录开始较晚或有缺失事件，部分牌区不完整', seq);
  }
  if (skill === QIAOZHI && source.kind === 8 && target.kind === 2 && count === 1 && supplied.length === 1) {
    confirmQiaozhiGain(state, source, actor, supplied[0], seq);
  }
  source.count = Math.max(0, source.count - count);
  removeOrder(source, known, count, position, side && position === POSITION.unknown && supplied.length === count);
  if (zhenhuanReturn && wholeZone) source.order = [];
  if (ids.length !== count) {
    const remainingEdges = source.kind === 1 ? new Set([...source.top, ...source.bottom]) : null;
    for (const id of known) locate(state, id, to, seq, null, supplied.includes(id));
    const candidates = outside ? [] : Object.values(state.cards);
    for (const item of candidates) {
      if (remainingEdges?.has(item.id) || !item.locations.includes(from)) continue;
      const locations = wholeZone ? item.locations.filter(key => key !== from) : item.locations;
      if (hiddenGain && CAILIAN.has(item.id)) item.locations = locations.length ? locations : ['?'];
      else item.locations = [...new Set([...locations, to])];
      item.lastSeq = seq;
    }
  } else {
    const tag = source.kind === 1 ? '摸牌' : source.kind === 2 ? '弃牌获得' : source.kind === 5 && source.seatId !== target.seatId ? `来自${seatLabel(state, source.seatId)}` : ZONE_NAMES[source.kind];
    for (const id of ids) locate(state, id, to, seq, target.kind === 5 ? tag : null, supplied.includes(id) || returnOrder.includes(id));
  }
  if (source.kind === 1 && state.historyComplete && previousCount > 0 && source.count === 0) state.deckCycleCompleted = true;
  target.count += count;
  // The confirmed placement list is last-in-first-out at the deck edge.
  const guanxingReturn = source.kind === 8 && target.kind === 1 && GUANXING_SKILLS.has(skill) &&
    (destination === POSITION.top || destination === POSITION.bottom);
  const lifoTopReturn = target.kind === 1 && destination === POSITION.top && (
    zongxuanReturn ||
    yichengTopReturn && !returnOrder.length ||
    [JIELI, TIANHOU2025, GUANXU, YASHI, QUANBIAN].includes(skill) && [8, 10].includes(source.kind)
  );
  const reversePlacement = (guanxingReturn || lifoTopReturn) && supplied.length === count && count > 1;
  const placed = reversePlacement ? known.slice().reverse() : known;
  const hiddenZongxuanOrder = zongxuanReturn && supplied.length !== count && count > 1;
  // ZhenHuan's native choice orders suits or types. Neither a list of moved
  // cards nor enumeration of the entire discard pile proves their draw order.
  const zhenhuanBatch = zhenhuanReturn && count > 1;
  addOrder(target, placed, count, destination, hiddenZongxuanOrder || zhenhuanBatch ? [] : placed);
  const collapseEmptyTop = zhenhuanReturn ||
    yichengTopReturn && !ids.length ||
    [JIELI, TIANHOU2025].includes(skill) && source.kind === 10 && target.kind === 1 && !ids.length && count > 1;
  if (collapseEmptyTop && !target.top.some(id => id > 0)) target.top = [];
  // With no identifiable card behind an unordered batch, the count suffices.
  if (siqiBatchReturn && !ids.length && !target.bottom.some(id => id > 0)) target.bottom = [];
  if (from !== to && (state.pending.siqiWindow || skill === SIQI && showFromPile)) {
    trackSiqiWindow(state, from, to, count, int(data.SrcSeatID), skill === SIQI && showFromPile && position === POSITION.bottom);
  }
  const zuilun = state.pending.zuilun;
  if (zuilunLift && validSeat(actor)) {
    state.pending.zuilun = { actor, zone: to, count, take: zuilun?.actor === actor && !zuilun.zone ? zuilun.take : undefined,
      ...(ids.length === count && { grid: [...ids, ...Array(count).fill(null)] }) };
  } else if (zuilun && (zuilun.zone === from && (!(zuilunTake || zuilunReturn) || source.count === 0) ||
      !zuilun.zone && (source.kind === 1 || target.kind === 1))) {
    delete state.pending.zuilun;
  }
  const yicheng = state.pending.yicheng;
  if (yichengLift && position === POSITION.top && validSeat(actor)) {
    const sameWindow = yicheng?.actor === actor && yicheng.type === OPT_SKILL_FLAG1 && (!yicheng.zone || yicheng.zone === to);
    const prevShown = sameWindow && yicheng.shown?.length ? yicheng.shown : [];
    const totalCount = (sameWindow ? yicheng.count ?? 0 : 0) + count;
    const shown = prevShown.length === totalCount ? prevShown :
      [...new Set([...prevShown, ...known])];
    state.pending.yicheng = { ...(sameWindow ? yicheng : {}), actor, type: OPT_SKILL_FLAG1, zone: to,
      count: totalCount, ...(shown.length ? { shown } : {}) };
  } else if (yichengReturn && yicheng?.actor === actor && (source.key === yicheng.zone || source.kind === 5 && source.seatId === actor)) {
    delete state.pending.yicheng;
  } else if (skill === YICHENG && yicheng?.actor === actor && yicheng.type === OPT_SKILL_FLAG1 && yicheng.zone) {
    if (source.key === yicheng.zone && target.kind === 5 && target.seatId === actor) {
      yicheng.swapOut = ids.length === count ? [...(yicheng.swapOut || []), ...ids] : null;
    } else if (source.kind === 5 && source.seatId === actor && target.key === yicheng.zone) {
      yicheng.swapIn = ids.length === count ? [...(yicheng.swapIn || []), ...ids] : null;
    }
    if (yicheng.swapOut?.length === 1 && yicheng.swapIn?.length === 1 && yicheng.shown?.length) {
      const slot = yicheng.shown.indexOf(yicheng.swapOut[0]);
      if (slot >= 0 && !yicheng.shown.includes(yicheng.swapIn[0])) {
        yicheng.shown = yicheng.shown.slice();
        yicheng.shown[slot] = yicheng.swapIn[0];
      }
      delete yicheng.swapOut;
      delete yicheng.swapIn;
    }
  }
  // A complete departure also eliminates cards whose identities were only possible here.
  if (source.kind === 5 && wholeZone) reveal(state, [], from, seq, 0, true);
  if (source.kind === 2 || target.kind === 2) delete state.pending.zongxuan;
  legacyAfterMove(state, data, seq, ids, legacyHelpers);
  rememberSources(state, data, source, target, supplied, ids, count, moveType, skill, actor);
  if (source.kind === 2) state.discardTurn = zhenhuanReturn && wholeZone ? [] : state.discardTurn.filter(id => !ids.includes(id));
  if (target.kind === 2) state.discardTurn = [...state.discardTurn.filter(id => !known.includes(id)), ...known];
  if (Number(data.MoveType) === 2 && [5, 6].includes(source.kind)) recent(state, source.seatId, ids, false);
  state.moves.push({ seq, from, to, count, ids, skill });
  if (state.moves.length > 40) state.moves.shift();
}

function spell(state, data, seq) {
  const skill = Number(data.SpellID), ids = cardIds(data.CardIDs);
  const seat = int(data.SeatID), effect = int(data.EffectIndex);
  if (validSeat(seat) && skill === 0xc12 && effect === 1) {
    state.skillUses ||= { complete: false, counts: {} };
    const key = `${skill}:${seat}`;
    state.skillUses.counts[key] = (state.skillUses.counts[key] || 0) + 1;
  }
  const yushiCounts = state.yushiUses?.counts;
  if (validSeat(seat) && skill === YUSHI && effect === 2 && yushiCounts) {
    yushiCounts[seat] = (yushiCounts[seat] ?? 0) + 1;
  }
  recent(state, data.SeatID, ids);
  const count = int(data.CardCount ?? data.card_count) ?? ids.length;
  if (validSeat(seat)) {
    if ([0x122, 0xbf9].includes(skill) && Number(data.EffectIndex) === 1) {
      delete state.pending[`known:${skill}:${seat}`];
      if (ids.length && ids.length === count) state.pending[`known:${skill}:${seat}`] = ids;
    }
    if (skill === 0xc55 && ids.length && ids.length === count) state.pending[`gain:${skill}:${seat}`] = ids;
    if (skill === 0xd6a && [1, 2].includes(Number(data.EffectIndex)) && count === 1 && ids.length === 1) state.pending[`gain:${skill}:${seat}`] = ids;
    if ([0xea6, 0xea9].includes(skill)) {
      delete state.pending[`return:${skill}:${seat}`];
      if (Number(data.EffectIndex) === 2 && Array.isArray(data.DestSeatIDs) && !data.DestSeatIDs.length && ids.length) state.pending[`return:${skill}:${seat}`] = ids;
    }
  }
  if (skill === 0xdb7 && Number(data.SrcSeatID) === state.selfSeatId && ids.length) state.pending.gainedDiscard = ids;
  if (CONSERVATIVE.has(skill)) note(state, `skill:${skill}`, `技能 ${skill} 的隐藏移牌仅保留可能归属`, seq);
}

function revealSkillHand(state, data, seq) {
  const skill = int(data.SpellID), type = int(data.Type);
  // QiangZhiPo enables ShowHands in SelectCardWindow; its hand-selection
  // request carries the complete target hand in Params (unlike base QiangZhi).
  if (!(skill === ZUIFENG && type === OPT_SKILL_FLAG1 ||
        skill === QIANGZHI_PO && type === OPT_SEL_CARD_HAND) || !validSeat(data.TargetSeatID)) return;
  const values = list(data.Params);
  // A missing, masked or invalid list must not erase prior observations. Native
  // SelectCardWindow consumes each Params entry as one complete hand card ID.
  if (!values.length || values.length !== data.Params.length || values.some(id => int(id) === null || int(id) <= 0)) return;
  const ids = cardIds(values);
  if (ids.length !== values.length) return;
  reveal(state, ids, zoneKey(5, Number(data.TargetSeatID)), seq, ids.length, true);
}

function revealZhitianTop(state, data, seq) {
  // Native ZhiTian2.DealCardZoneCards consumes Datas in pile order for
  // OPT_DEALCARD_ZONE_CARDS (30) / OPT_LOOKTOP_RESULT (50), not type 73 tips.
  if (int(data.SpellID) !== 0xea0 || ![30, 50].includes(int(data.Type))) return;
  const values = data.Datas;
  if (!Array.isArray(values) || !values.length || values.length > 7 ||
      values.some(id => !Number.isInteger(id) || id <= 0 || id >= 0xffff) || new Set(values).size !== values.length) return;
  const target = zone(state, zoneKey(1));
  for (const id of values) locate(state, id, target.key, seq);
  target.top = values.slice();
  target.bottom = target.bottom.filter(id => !values.includes(id));
  target.count = Math.max(target.count, values.length);
}

function revealSkillPile(state, data, seq) {
  if (int(data.Type) !== OPT_SKILL_FLAG1) return;
  const values = data.Params;
  let ids, side;
  if (int(data.SpellID) === SIQI) {
    if (!validPileIds(values) || values.length > 3) return;
    // OutsideCards can also be a repeated choice among cards already lifted
    // into the skill window. It is never a second deck movement.
    const window = state.pending.siqiWindow;
    if (window) {
      const actor = int(data.SrcSeatID);
      if ((actor === null || window.actor === null || actor === window.actor) && values.length <= window.count &&
          values.every(id => !state.cards[id] || state.cards[id].locations.some(key => key === window.zone || key === '?'))) {
        reveal(state, values, window.zone, seq);
      }
      return;
    }
    const pile = zone(state, zoneKey(1));
    if (values.some((id, i) => {
      const item = state.cards[id], slot = pile.bottom.indexOf(id);
      return item && !item.locations.some(key => key === pile.key || key === '?') ||
        pile.bottom[i] && pile.bottom[i] !== id || slot >= 0 && slot !== i;
    })) return;
    observePilePrefix(state, pile, 'bottom', values, seq);
    return;
  } else if (int(data.SpellID) === JIELI) {
    // GuanXuWindow.SetCardIds: [pileCount, handCount, ...pile, ...hand].
    if (!Array.isArray(values)) return;
    const [pileCount, handCount] = values;
    if (!Number.isInteger(pileCount) || pileCount < 1 || pileCount > 32 ||
        !Number.isInteger(handCount) || handCount < 0 || handCount > 200 ||
        values.length !== 2 + pileCount + handCount) return;
    ids = values.slice(2, 2 + pileCount); side = 'top';
    if (!validPileIds(ids)) return;
    const actor = int(data.SrcSeatID);
    if (validSeat(actor) && !state.pending[`legacyExchange:${JIELI}:${actor}`]) {
      state.pending[`legacyExchange:${JIELI}:${actor}`] = {
        skill: JIELI, turn: state.turn, target: int(data.TargetSeatID), pile: ids.slice(), topPile: ids.slice(), hand: [], seq,
      };
    }
  } else return;
  observePilePrefix(state, zone(state, zoneKey(1)), side, ids, seq);
}

// The native protocol classes use getters over Protocol/ProtoObj while forks
// may pass their body directly. Normalize only fields used by this reducer.
// An empty wrapper array must not mask a populated body array.
const cardFields = Object.entries(cardFieldNames);
export function normalizeCardPayload(payload = {}) {
  const queue = [payload], sources = [], seen = new Set();
  for (let index = 0; index < queue.length && index < 32; index++) {
    const value = queue[index];
    if (!value || typeof value !== 'object' || seen.has(value)) continue;
    seen.add(value); sources.push(value);
    for (const key of cardPacketWrappers) {
      if (value[key] && typeof value[key] === 'object') queue.push(value[key]);
    }
  }
  const result = { ...payload };
  const pick = names => {
    let empty;
    for (const source of sources) for (const name of names) {
      const value = source[name];
      if (value === undefined || value === null) continue;
      if (typeof value === 'object' && value.length === 0) { empty = value; continue; }
      return value;
    }
    return empty;
  };
  for (const [key, names] of cardFields) {
    const value = pick(names);
    if (value !== undefined) result[key] = value;
  }
  return result;
}

export function reduce(previous, event) {
  return applyEvent(previous, event, false);
}

// Only for a privately owned live model. Journal consumers retain immutable history.
export function reduceLive(previous, event) {
  return applyEvent(previous, event, true);
}

function applyEvent(previous, event, live) {
  if (!event || !EVENT_TYPES.has(event.type)) return previous;
  const data = event.type.startsWith('toolbox:') ? event.payload || {} : normalizeCardPayload(event.payload);
  if (data.isSend || event.type === 'toolbox:snapshot' && (data.pokerReplay || data.pokerTable)) return previous;
  const seq = Number(event.seq) || previous.lastSeq + 1;
  const changedSession = previous.sessionId !== null && event.sessionId != null && event.sessionId !== previous.sessionId;
  if (!changedSession && seq <= previous.lastSeq) return previous;
  // Stage writes until the event succeeds. Moves typically touch only a few cards.
  let draft, touched;
  let state;
  if (changedSession) state = initialState();
  else if (live && event.type === 'PubGsCMoveCard') {
    state = clone({ ...previous, cards: null });
    touched = Object.create(null);
    draft = state.cards = new Proxy({ ...previous.cards }, {
      get(cards, key) {
        if (Object.prototype.hasOwnProperty.call(cards, key) && !Object.prototype.hasOwnProperty.call(touched, key)) {
          touched[key] = cards[key] = clone(cards[key]);
        }
        return cards[key];
      },
      set(cards, key, value) { touched[key] = cards[key] = value; return true; },
    });
  } else state = clone(previous);
  state.sessionId = event.sessionId ?? state.sessionId;
  state.lastSeq = seq;
  state.lastEvent = event.type;
  if (['GsCRoleOptTargetNtf', 'CGsRoleSpellOptRep'].includes(event.type))
    legacyReveal(state, data, seq, { ...legacyHelpers, eventType: event.type });
  legacyEvent(state, data, seq, event.type, legacyHelpers);
  reduceSkillHints(state, data, seq, event.type);
  switch (event.type) {
    case 'toolbox:snapshot': snapshot(state, data, seq); break;
    case 'toolbox:gap': forget(state, String(data.reason || '事件记录存在缺口'), seq); break;
    case 'MsgGamePlayCardNtf': {
      const ids = cardIds(data.CardList);
      const complete = ids.length > 0 && !data.IsResume;
      const before = state;
      state = { ...initialState(), sessionId: state.sessionId, lastSeq: seq, selfSeatId: state.selfSeatId,
        mode: state.mode, seats: state.seats, active: true, historyComplete: complete, seenHistoryComplete: complete,
        deckIds: ids, deckStartSeq: seq, deckRemaining: complete ? ids.length : null, lastEvent: event.type,
        skillUses: { complete: !data.IsResume, counts: {} } };
      if (complete) state.yushiUses = { round: 1, counts: {} };
      if (!ids.length) note(state, 'no-deck', '开局牌表缺失，牌堆总数未知', seq);
      if (data.IsResume) note(state, 'history-gap', '断线重连：仅记录重新确认的明牌', seq);
      if (complete) {
        for (const id of ids) locate(state, id, zoneKey(1), seq, null, false);
        zone(state, zoneKey(1)).count = ids.length;
      }
      flags(state);
      if (before.mode.sceneName) state.mode.sceneName = before.mode.sceneName;
      break;
    }
    case 'PubGsCMoveCard': move(state, data, seq); state.active = true; break;
    case 'PubGsCUseCard': if (Number(data.useType ?? 1) === 1) recent(state, data.SeatID, cardIds(data.CardIDs?.length ? data.CardIDs : [data.CardID])); break;
    case 'PubGsCUseSpell': spell(state, data, seq); break;
    case 'MsgGameTurnNtf': {
      // TurnCnt feeds the native table round display. GsCGamephaseNtf only advances a player's turn.
      const round = int(data.TurnCnt);
      if (Number.isSafeInteger(round) && round > (state.yushiUses?.round ?? 0)) {
        state.yushiUses = { round, counts: data.IsResume ? null : {} };
      }
      startTurn(state, data.SeatID, data.TurnCnt);
      break;
    }
    case 'GsCGamephaseNtf':
      if (Number(data.Round) === 0 && (Number(data.SeatID) !== state.currentSeatId || state.phase !== 0)) startTurn(state, data.SeatID);
      state.phase = int(data.Round);
      if (validSeat(data.SeatID)) state.currentSeatId = Number(data.SeatID);
      break;
    case 'MsgGameRoundNtf': state.pending.roundPassed = !!data.isPassed; break;
    case 'MsgReconnectGame': forget(state, '断线重连：仅记录重新确认的明牌', seq); state.connected = true; break;
    case 'MsgReconnectGameHand': {
      const seat = data.SeatIndex ?? data.seat_id ?? data.seatId;
      const ids = cardIds(data.CardIDs ?? data.hand_cards);
      if (validSeat(seat)) reveal(state, ids, zoneKey(5, seat), seq, int(data.Count ?? data.hand_count), true);
      break;
    }
    case 'decodeClientGetCardInfoResp': {
      if (validSeat(data.SeatID)) reveal(state, cardIds(data.CardIDs ?? data.CardList), zoneKey(5, data.SeatID), seq);
      break;
    }
    case 'ClientHappyGetFriendHandcardRep':
      if ((data.error_id === undefined || [0, 1].includes(Number(data.error_id))) && validSeat(data.SeatID)) reveal(state, cardIds(data.CardIDs ?? data.CardList), zoneKey(5, data.SeatID), seq);
      break;
    case 'decodeGameDealPileTopCardList': {
      const ids = cardIds(data.list_card_id);
      if (data.IsResume && ids.length) {
        const target = zone(state, zoneKey(1));
        for (const id of ids) locate(state, id, target.key, seq);
        target.top = ids;
        target.count = Math.max(target.count, ids.length);
      }
      break;
    }
    case 'SmsgGameSetCharacter': {
      const infos = Array.isArray(data.Infos) ? data.Infos : [];
      if (state.selfSeatId === null && state.mode.flags.includes('ddz') && infos.length === 1) state.selfSeatId = int(infos[0].SeatID);
      for (const item of infos) {
        if (validSeat(item.SeatID)) state.seats[item.SeatID] = { ...state.seats[item.SeatID], seatId: Number(item.SeatID), generals: [item.CharacterID] };
      }
      break;
    }
    case 'GsCGuoZhanSetCharacter': {
      if (!validSeat(data.SeatID)) break;
      const seat = state.seats[data.SeatID] ||= { seatId: Number(data.SeatID), generals: [null, null] };
      seat.generals ||= [null, null];
      for (const item of data.GeneralData || []) if ([0, 1].includes(Number(item.index))) seat.generals[item.index] = item.cardID;
      break;
    }
    case 'GsCRoleOptTargetNtf':
      revealSkillHand(state, data, seq);
      revealSkillPile(state, data, seq);
      if (int(data.SpellID) === YICHENG) recordYichengPrompt(state, data, seq);
      if (int(data.SpellID) === ZUILUN) recordZuilunPrompt(state, data, seq);
      if (int(data.SpellID) === ZONGXUAN_PO && int(data.Type) === OPT_SEL_ACT && data.Params != null) {
        recordZongxuanCandidates(state, ZONGXUAN_PO, int(data.SeatID) ?? int(data.SrcSeatID), data.Params, seq);
      }
      if (CONSERVATIVE.has(Number(data.SpellID))) note(state, `skill:${data.SpellID}`, `技能 ${data.SpellID} 的隐藏移牌仅保留可能归属`, seq);
      break;
    case 'CGsRoleSpellOptRep':
      recordZuilunDrag(state, data);
      revealZhitianTop(state, data, seq);
      if (CONSERVATIVE.has(Number(data.SpellID))) note(state, `skill:${data.SpellID}`, `技能 ${data.SpellID} 的隐藏移牌仅保留可能归属`, seq);
      break;
    case 'MsgClientOperateInGameNtf': recordYichengPlacement(state, data); break;
    case 'SmsgGamePlayerDead':
      if (validSeat(data.SeatID)) (state.seats[data.SeatID] ||= { seatId: Number(data.SeatID) }).dead = true;
      break;
    case 'MsgGameOver': state.active = false; break;
    case 'ClientLeavetableRep':
      state = { ...initialState(), sessionId: state.sessionId, lastSeq: seq, selfSeatId: state.selfSeatId }; break;
    case 'ClientLoginRep':
      if (state.pending.account && data.userID && state.pending.account !== String(data.userID)) state = { ...initialState(), sessionId: state.sessionId, lastSeq: seq };
      if (data.userID) state.pending.account = String(data.userID);
      break;
  }
  pruneSources(state, previous, event.type, data);
  if (draft && state.cards === draft) {
    Object.assign(previous.cards, touched);
    state.cards = previous.cards;
  }
  return state;
}

const legacyHelpers = { reveal, zone, locate, zoneKey, cardIds, validSeat, int };

export function cardsInZone(state, key, certainty = 'known') {
  return Object.values(state.cards).filter(item => item.locations.includes(key) &&
    (certainty === 'all' || (certainty === 'known' ? item.locations.length === 1 : item.locations.length > 1))).map(item => item.id);
}

export function indexHandCards(state) {
  const hands = new Map();
  for (const { id, locations, seen } of Object.values(state.cards)) {
    const known = locations.length === 1;
    const observed = !known && seen && locations.every(key => key.startsWith('5:'));
    for (const key of locations) {
      if (!key.startsWith('5:')) continue;
      if (!hands.has(key)) hands.set(key, { known: [], possible: [], observed: [] });
      const hand = hands.get(key);
      const cards = known ? hand.known : hand.possible;
      if (cards.at(-1) === id) continue;
      cards.push(id);
      if (observed) hand.observed.push(id);
    }
  }
  return hands;
}

export function seatLabel(state, seatId) {
  const seat = state.seats[seatId];
  if (seat?.name) return seat.name;
  if (Number.isInteger(seat?.position) && seat.position > 0) return `${seat.position}号位`;
  // Protocol IDs can be sparse or one-based. Never invent an action order.
  return `玩家（ID ${seatId}）`;
}

// Broad hidden-deal candidates are useful only after a fully observed pile has
// run out and only one living player's hand is still uncertain. Fully visible
// teammates can be excluded even in multiplayer modes. Observations do not need
// this gate.
export function observedHandCandidates(state, seatId, hands) {
  if (!state.active || state.seats[seatId]?.dead) return [];
  if (hands) return hands.get(zoneKey(5, seatId))?.observed ?? [];
  return cardsInZone(state, zoneKey(5, seatId), 'possible').filter(id => {
    const item = state.cards[id];
    return item.seen && item.locations.every(key => key.startsWith('5:'));
  });
}

export function handCandidates(state, seatId, hands) {
  if (!state.active || !state.historyComplete || !state.deckCycleCompleted || !validSeat(state.selfSeatId)) return [];
  const living = Object.values(state.seats).filter(seat => seat.dead !== true);
  if (!living.some(seat => seat.seatId === state.selfSeatId) || seatId === state.selfSeatId) return [];
  const uncertain = living.filter(seat => {
    const key = zoneKey(5, seat.seatId), hand = state.zones[key];
    const known = hands ? hands.get(key)?.known.length ?? 0 : cardsInZone(state, key).length;
    return !hand || hand.countExact === false || known !== hand.count;
  });
  if (uncertain.length !== 1 || uncertain[0].seatId !== seatId) return [];
  const key = zoneKey(5, seatId);
  return hands ? hands.get(key)?.possible ?? [] : cardsInZone(state, key, 'possible');
}

export function unknownCards(state) {
  return Object.values(state.cards).filter(item => item.locations.length !== 1 || item.locations[0] === '?').map(item => item.id);
}

const DEFENSIVE_HORSES = new Set(['爪黄飞电', '的卢', '绝影', '骅骝', '绝尘金戈']);
const OFFENSIVE_HORSES = new Set(['赤兔', '大宛', '紫骍', '紫騂', '惊帆', '七彩神鹿']);
const CARD_GROUPS = ['basic', 'trick', 'equip', 'other'];
const FALLBACK_CARD_GROUPS = {
  basic: new Set(['闪', '桃', '酒', '毒', '闪闪']),
  trick: new Set([
    '乐不思蜀', '兵粮寸断', '闪电', '无懈可击', '过河拆桥', '顺手牵羊', '无中生有', '铁索连环',
    '决斗', '南蛮入侵', '万箭齐发', '五谷丰登', '桃园结义', '借刀杀人', '火攻',
    '远交近攻', '知己知彼', '以逸待劳', '调虎离山', '联军盛宴', '挟天子以令诸侯', '水淹七军', '树上开花',
  ]),
  equip: new Set([
    '诸葛连弩', '青龙偃月刀', '青釭剑', '雌雄双股剑', '丈八蛇矛', '贯石斧', '方天画戟', '麒麟弓',
    '朱雀羽扇', '古锭刀', '寒冰剑', '三尖两刃刀', '八卦阵', '仁王盾', '白银狮子', '藤甲', '护心镜', '木牛流马', '太平要术',
  ]),
};
const SLASH_ORDER = ['杀', '普通杀', '火杀', '雷杀', '冰杀', '红杀', '黑杀'];

function slashKind(info) {
  const type = String(info.cardClass || '').split('.').at(-1);
  if (/^(?:火杀|火焰杀)$/.test(info.name) || type === 'HuoShaNCard') return '火杀';
  if (/^(?:雷杀|雷电杀)$/.test(info.name) || type === 'LeiShaNCard') return '雷杀';
  if (/^(?:冰杀|冰霜杀)$/.test(info.name) || type === 'BingShaNCard') return '冰杀';
  return info.name === '杀' || info.name === '普通杀' || type === 'ShaNCard' ? '普通杀' : null;
}

function horseKind(info) {
  if (Number(info.type) === 3) {
    if (info.subType === 3) return '+1';
    if (info.subType === 4) return '-1';
  }
  if (DEFENSIVE_HORSES.has(info.name)) return '+1';
  if (OFFENSIVE_HORSES.has(info.name)) return '-1';
  return null;
}

function cardGroup(info, slash, horse) {
  if (slash) return 'basic';
  if (horse) return 'equip';
  const type = Number(info.type);
  if (type >= 1 && type <= 3 && Number.isInteger(type)) return CARD_GROUPS[type - 1];
  for (const [group, names] of Object.entries(FALLBACK_CARD_GROUPS)) {
    if (names.has(info.name)) return group;
  }
  return 'other';
}

function addCardNames(info, add, slash = slashKind(info), horse = horseKind(info)) {
  if (!slash) { add(horse ?? info.name); return; }
  add('杀'); add(slash, true);
  if (info.suit === 1 || info.suit === 2) add('红杀', true);
  if (info.suit === 3 || info.suit === 4) add('黑杀', true);
}

export function queryCardNames(cards, getMeta) {
  const names = new Set();
  const addName = name => names.add(name);
  for (const { id } of cards) addCardNames(getMeta(id), addName);
  return [...names];
}

export function deckComposition(state, groupBy = 'name', getMeta = id => ({ name: '卡牌 ' + id })) {
  const initial = [...new Set(state.deckIds)], groups = new Map();
  const add = (key, id, subgroup = false, group) => {
    const row = groups.get(key) || { key, ids: [], subgroup };
    if (group && (!row.cardGroup || row.cardGroup === 'other')) row.cardGroup = group;
    row.ids.push(id); groups.set(key, row);
  };
  for (const id of initial) {
    const info = getMeta(id);
    if (groupBy === 'suit') add(String(info.suit || 0), id);
    else if (groupBy === 'number') add(String(info.number || 0), id);
    else {
      const slash = slashKind(info), horse = horseKind(info);
      const group = cardGroup(info, slash, horse);
      addCardNames(info, (key, subgroup) => add(key, id, subgroup, group), slash, horse);
    }
  }
  const rows = [...groups.values()].map(row => {
    const seenIds = row.ids.filter(id => seenInCycle(state, id));
    return { ...row, seenIds, total: row.ids.length, seen: seenIds.length, unseen: row.ids.length - seenIds.length };
  });
  const slashRank = key => {
    const rank = SLASH_ORDER.indexOf(key);
    return rank < 0 ? SLASH_ORDER.length : rank;
  };
  rows.sort((a, b) => {
    if (groupBy !== 'name') return Number(a.key) - Number(b.key);
    return CARD_GROUPS.indexOf(a.cardGroup) - CARD_GROUPS.indexOf(b.cardGroup) ||
      (a.cardGroup === 'basic' ? slashRank(a.key) - slashRank(b.key) : 0) ||
      b.total - a.total || a.key.localeCompare(b.key, 'zh-CN');
  });
  const seen = initial.filter(id => seenInCycle(state, id)).length;
  return { available: initial.length > 0, total: initial.length, seen, unseen: initial.length - seen,
    complete: state.historyComplete && state.seenHistoryComplete === true, rows };
}

export function metadata(game, id) {
  let value;
  try { value = game?.getCardMeta?.(id); } catch { /* Missing definitions stay explicit. */ }
  value ||= {};
  const cardClass = String(value.cardClass ?? value.ClassName ?? value.className ?? '');
  let name = String(value.name ?? value.CardName ?? value.Name ?? `卡牌 ${id}`);
  if (name === '杀') name = ({ HuoShaNCard: '火杀', LeiShaNCard: '雷杀', BingShaNCard: '冰杀' }[cardClass.split('.').at(-1)] || name);
  return { id: Number(id), name,
    suit: Number(value.suit ?? value.FlowerOnSeat ?? value.CardFlower ?? value.color) || 0,
    number: Number(value.number ?? value.CardNumber ?? value.Number) || 0,
    type: value.type ?? value.CardType ?? value.Type ?? 0,
    subType: Number(value.subType ?? value.SubType ?? value.CardSubType) || 0,
    cardClass };
}

export function sortCards(ids, mode, getMeta) {
  const fields = { suit: ['suit', 'type', 'number'], type: ['type', 'suit', 'number'], number: ['number', 'suit', 'type'] }[mode];
  if (!fields) return ids.slice();
  return ids.map((id, index) => ({ id, index, meta: getMeta(id) })).sort((a, b) => {
    for (const field of fields) {
      const left = a.meta[field], right = b.meta[field];
      const difference = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right), 'zh-CN');
      if (difference) return difference;
    }
    return a.index - b.index;
  }).map(item => item.id);
}

function matchesQueryName(info, name, exactName) {
  if (name === '+1' || name === '-1') return horseKind(info) === name;
  if (!exactName) return info.name.includes(name);
  const kind = slashKind(info);
  if (name === '杀') return Boolean(kind);
  if (name === '红杀') return Boolean(kind) && (info.suit === 1 || info.suit === 2);
  if (name === '黑杀') return Boolean(kind) && (info.suit === 3 || info.suit === 4);
  return (kind || info.name) === name;
}

export function queryCardPreview(cards, criteria, getMeta, limit) {
  const { name, exactName, suit, number, zone } = criteria;
  const selectedSuit = Number(suit), selectedNumber = Number(number);
  const ids = [];
  let total = 0;
  for (const { id, locations } of cards) {
    if (zone && !locations.some(key => key.split(':', 1)[0] === zone)) continue;
    if (name || suit || number) {
      const info = getMeta(id);
      if ((suit && info.suit !== selectedSuit) || (number && info.number !== selectedNumber)) continue;
      if (name && !matchesQueryName(info, name, exactName)) continue;
    }
    total++;
    if (ids.length < limit) ids.push(id);
  }
  return { ids, total };
}

export function queryCards(state, criteria, getMeta) {
  return queryCardPreview(Object.values(state.cards), criteria, getMeta, Infinity).ids;
}
