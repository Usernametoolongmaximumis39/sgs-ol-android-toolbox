import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialState, reduce } from '../shared/plugins/cards/model.js';
import { handSource } from '../shared/plugins/cards/source-memory.js';
import { cardNotes, createSourceReader, sourceSkillNames } from '../shared/plugins/cards/source-description.js';

function table() {
  let state = initialState(), seq = 0;
  const prefs = {};
  const ctx = { settings: { get: (key, fallback) => prefs[key] ?? fallback }, game: {
    getConfigData(name) {
      assert.equal(name, 'cha_spell');
      return { GameSpells: { spell: [{ a: 501, c: '仁德' }, { a: 502, c: '缔盟' }, { a: 503, c: '英姿' },
        { a: 504, c: '无中生有' }, { a: 505, c: '忘隙' }, { a: 506, c: '五谷丰登' }] } };
    },
  } };
  const describe = createSourceReader(ctx, { 顺手牵羊: '顺手' });
  const send = (type, payload = {}, sessionId = 'a') => state = reduce(state, { type, payload, sessionId, seq: ++seq });
  const move = (from, to, ids, options) => send('PubGsCMoveCard', {
    FromZone: from[0], FromID: from[1] ?? 255, ToZone: to[0], ToID: to[1] ?? 255,
    CardIDs: ids, CardCount: ids.length, MoveType: 18, ...options,
  });
  send('MsgGamePlayCardNtf', { CardList: [1, 2, 3, 4, 5, 6, 7, 8] });
  send('toolbox:snapshot', { inGame: true, selfSeatId: 0, seats: [
    { seatId: 0, position: 1, name: '甲' }, { seatId: 9, position: 2, name: '乙' },
    { seatId: 5, position: 3, name: '丙' }, { seatId: 99, viewId: 4 },
  ] });
  return { send, move, prefs, get state() { return state; },
    card(id = 1, possible = false) { return describe(state, id, possible); },
    take(id = 1) { return move([5, 9], [5, 0], [id], { SpellID: 4, MoveType: 8, SrcSeatID: 0 }); } };
}

test('existing notes survive source changes and disabling labels, movement history stays out of titles', () => {
  const t = table();
  t.take();
  const { tags } = t.state.cards[1];
  const original = [...tags];
  tags.push('展示', '炁', '摸牌', '弃牌获得', '装备', '捷悟');
  assert.equal(cardNotes(t.state.cards[1]), '展示 / 炁 / 捷悟');
  assert.ok(t.card());
  t.prefs.labels = false;
  assert.equal(t.card(), null);
  assert.equal(cardNotes(t.state.cards[1]), '展示 / 炁 / 捷悟');
  assert.deepEqual(tags.slice(0, original.length), original);
  assert.equal(cardNotes(), '');
});

test('source describes a single acquisition and keeps actor, previous holder and beneficiary separate', () => {
  const t = table();
  t.take();
  assert.equal(t.card().brief, '2顺手');
  assert.match(t.card().detail, /顺手牵羊.*2号位 乙的手牌/);
  const before = t.state;
  t.move([5, 0], [5, 5], [1], { SpellID: 502, SrcSeatID: 9, MoveType: 11 });
  assert.match(t.card().detail, /2号位 乙.*缔盟.*你的手牌/);
  assert.equal(handSource(before, 1).holder, 0, 'replay must not mutate the previous state');
  assert.doesNotMatch(t.card().detail, /顺手|3号位|甲/);
  t.move([5, 5], [5, 0], [1], { SpellID: 501, SrcSeatID: 5, MoveType: 27 });
  assert.equal(t.card().brief, '3仁德');
  assert.match(t.card().detail, /3号位 丙.*仁德/);
  assert.doesNotMatch(t.card().detail, /2号位|顺手|缔盟/);
  assert.ok(t.state.cards[1].tags.length > 1, 'legacy observation history remains intact');
  t.send('toolbox:snapshot', { handCardIds: [1] });
  t.send('MsgGameTurnNtf', { SeatID: 5, TurnCnt: 2 });
  assert.equal(t.card().brief, '3仁德');
});

test('loss, disposal and deck recycling cannot restore stale labels', () => {
  const t = table();
  t.take();
  t.move([5, 0], [2], [1], { MoveType: 4 });
  assert.equal(t.card(), null);
  t.move([2], [5, 0], [1]);
  assert.equal(t.card().brief, '弃牌堆');
  assert.doesNotMatch(t.card().detail, /顺手|乙/);
  t.move([5, 0], [2], [1], { MoveType: 4 });
  t.move([2], [9], [1], { MoveType: 7 });
  t.move([1], [5, 0], [1], { MoveType: 1 });
  assert.equal(t.card(), null);
  assert.ok(t.state.cards[1].tags.includes('摸牌'));
  t.move([5, 9], [5, 0], [2, 3], { MoveType: 27, SpellID: 501, SrcSeatID: 9 });
  assert.equal(t.card(2).brief, '2仁德');
  assert.match(t.card(3).detail, /乙.*仁德.*交给你/);
  t.move([5, 0], [6, 0], [2], { MoveType: 15 });
  assert.equal(t.card(2), null);
  assert.equal(t.card(3).brief, '2仁德');
});

test('random draws stay unmarked even with a skill, an actor, multiple cards or old source data', () => {
  for (const SpellID of [503, 504, 505]) {
    const t = table();
    for (const [ids, MoveType] of [[[1, 2], 1], [[3, 4], 18], [[5], 8]]) {
      t.move([1], [5, 0], ids, { MoveType, SpellID, SrcSeatID: 9 });
      for (const id of ids) {
        assert.equal(t.card(id), null);
        assert.equal(handSource(t.state, id), null);
        assert.deepEqual(t.state.cards[id].locations, ['5:0']);
        assert.ok(t.state.cards[id].tags.includes('摸牌'));
      }
    }
    assert.equal(t.state.origins, undefined);
    t.state.origins = { 1: { at: '5:0', holder: 0, from: 1, skill: SpellID, actor: 9, move: 1 } };
    assert.equal(t.card(1), null);
    t.move([5, 0], [5, 5], [1, 2], { MoveType: 27, SpellID: 501, SrcSeatID: 0 });
    for (const id of [1, 2]) assert.match(t.card(id).detail, /仁德/);
  }
});

test('public table picks keep their source, a private selection from the pile does not', () => {
  const t = table();
  for (const [kind, id] of [[3, 1], [8, 2], [10, 3]]) {
    const effect = { SpellID: 506, SrcSeatID: 0 };
    t.move([1], [kind], [id], { ...effect, MoveType: 15 });
    t.move([kind], [5, 0], [id], { ...effect, MoveType: 18 });
    if (kind === 3) assert.equal(t.card(id).brief, '五谷');
    else assert.equal(t.card(id), null);
  }
});

test('a partial native snapshot during a multi-card transfer cannot erase the missing middle source', () => {
  const t = table();
  t.move([5, 9], [5, 0], [3, 1, 2], { MoveType: 27, SpellID: 501, SrcSeatID: 9 });
  const snapshot = (handCount, handCardIds) => t.send('toolbox:snapshot', { handCardIds,
    seats: [{ seatId: 0, handCount, handCardIds }] });
  for (const visible of [[], [3], [2, 3], [1, 2, 3]]) {
    snapshot(3, visible);
    for (const id of [1, 2, 3]) assert.match(t.card(id).detail, /乙.*仁德/);
    assert.equal(t.state.zones['5:0'].count, 3);
  }
  snapshot(2, [3, 2]);
  assert.equal(t.card(1), null);
  snapshot(3, [3, 1, 2]);
  assert.equal(t.card(1), null, 'a full departure remains authoritative');
  for (const id of [2, 3]) assert.equal(t.card(id).brief, '2仁德');
});

test('a visible location does not prove how the card arrived', () => {
  const t = table();
  t.send('PubGsCUseSpell', { SeatID: 0, SpellID: 4, CardIDs: [8] });
  t.move([1], [5, 0], [1], { MoveType: 1 });
  assert.equal(t.card(), null, 'never infer a skill from an unrelated prior action');
  t.move([5, 9], [5, 0], [4], { MoveType: 8 });
  assert.doesNotMatch(t.card(4).detail, /顺手/, 'physical card 4 is not SpellID 4');
  t.move([5, 99], [5, 0], [3]);
  assert.match(t.card(3).detail, /玩家（ID 99）/);
  assert.doesNotMatch(t.card(3).detail, /4号位/);
  t.send('toolbox:snapshot', { inGame: true, handCardIds: [1, 3, 4, 7] });
  assert.equal(t.card(7), null);
  t.state.cards[7].tags = ['来自旧记录', '弃牌获得'];
  assert.equal(t.card(7), null, 'old tags are historical and may refer to an earlier owner');
  t.move([1], [5, 0], [5], { MoveType: 1, SpellID: 60000 });
  assert.equal(t.card(5), null, 'no unhelpful numeric or unknown skill placeholder');
  t.move([8], [5, 0], [6], { MoveType: 18 });
  assert.equal(t.card(6), null, 'internal temporary zone names do not explain an acquisition');
});

test('a chain through a temporary zone follows only the same public actor and effect in the same turn', () => {
  const t = table();
  t.move([5, 9], [10, 5], [1, 2, 3], { MoveType: 15, SpellID: 502, SrcSeatID: 5 });
  assert.equal(t.card(), null);
  t.move([10, 5], [5, 0], [1], { MoveType: 11, SpellID: 502, SrcSeatID: 5 });
  assert.match(t.card().detail, /丙.*缔盟.*乙的手牌/);
  t.move([10, 5], [5, 0], [2], { MoveType: 11, SpellID: 502, SrcSeatID: 0 });
  assert.doesNotMatch(t.card(2).detail, /丙|乙/);
  t.send('MsgGameTurnNtf', { SeatID: 5, TurnCnt: 4 });
  t.move([10, 5], [5, 0], [3], { MoveType: 11, SpellID: 502, SrcSeatID: 5 });
  assert.doesNotMatch(t.card(3).detail, /乙/);
  t.move([5, 9], [3], [4], { MoveType: 2, SpellID: 4, SrcSeatID: 9 });
  t.move([3], [5, 0], [4], { MoveType: 18 });
  assert.equal(t.card(4), null, 'a card used on the table is not necessarily the effect that recovered it');
  t.move([6, 9], [5, 0], [5], { SpellID: 4, SrcSeatID: 0, MoveType: 8 });
  assert.match(t.card(5).detail, /顺手牵羊.*乙的装备区/);
  t.move([7, 9], [5, 0], [6], { SpellID: 4, SrcSeatID: 0, MoveType: 8 });
  assert.match(t.card(6).detail, /顺手牵羊.*乙的判定区/);
});

test('hidden moves, count-only deductions, malformed IDs, display-only or game-over notices never invent labels', () => {
  for (const [ids, count, type] of [[[], 1, 8], [[0], 1, 8], [[1, 1], 2, 8], [[1, 0], 2, 8],
    [[1], 2, 8], [[1, 2], 1, 8], [[65535], 1, 8], [[1], 1, 21], [[1], 1, 24], [[1], 1, 6]]) {
    const t = table();
    t.send('toolbox:snapshot', { seats: [{ seatId: 9, handCount: 1, knownHandCardIds: [1] }] });
    t.move([5, 9], [5, 0], ids, { CardCount: count, MoveType: type, SpellID: 4, SrcSeatID: 0 });
    t.send('toolbox:snapshot', { handCardIds: [1] });
    assert.equal(t.card(), null, JSON.stringify([ids, count, type]));
    assert.equal(t.card(65535), null);
  }
  const t = table();
  t.move([5, 9], [5, 5], [1, 2], { MoveType: 27, SpellID: 501, SrcSeatID: 9 });
  assert.ok(t.card());
  assert.equal(t.card(1, true), null);
  t.move([5, 5], [5, 9], [], { MoveType: 8, CardCount: 1, SpellID: 4 });
  t.send('toolbox:snapshot', { seats: [{ seatId: 5, knownHandCardIds: [2], handCount: 1 }] });
  assert.equal(t.card(), null);
  assert.equal(t.card(2), null);
});

test('reset boundaries never relabel a re-confirmed hand, even with the same IDs', () => {
  for (const [event, payload, session] of [
    ['toolbox:gap', {}], ['MsgReconnectGame', {}], ['MsgReconnectGameHand', { SeatIndex: 0, CardIDs: [1], Count: 1 }],
    ['MsgGamePlayCardNtf', { CardList: [1], IsResume: true }], ['MsgGameTurnNtf', { SeatID: 0, IsResume: true }],
    ['toolbox:snapshot', { inGame: false }], ['toolbox:snapshot', { handCardIds: [] }],
    ['toolbox:snapshot', { selfSeatId: 9 }], ['toolbox:snapshot', { emptySeatIds: [9] }],
    ['toolbox:snapshot', { seats: [{ seatId: 9, name: '另一个人' }] }],
    ['SmsgGamePlayerDead', { SeatID: 0 }], ['MsgGameOver', {}], ['ClientLeavetableRep', {}],
    ['ClientLoginRep', { userID: 777 }], ['toolbox:snapshot', {}, 'b'],
  ]) {
    const t = table();
    t.take();
    assert.ok(t.card());
    t.send(event, payload, session);
    t.send('toolbox:snapshot', { selfSeatId: 0, handCardIds: [1], inGame: true, seats: [{ seatId: 0, dead: false }] }, session);
    assert.equal(t.card(), null, event);
    assert.equal(t.state.origins, undefined, event);
  }
});

test('switches and native event field aliases do not expand the visibility boundary', () => {
  const t = table();
  t.prefs.labels = false;
  t.send('PubGsCMoveCard', { Protocol: { fromId: 9, fromZone: 5, toId: 0, toZone: 5,
    cardIds: [2], cardCount: 1, moveType: 8, spellId: 4, srcSeatId: 0 } });
  assert.equal(t.card(2), null);
  t.prefs.labels = true;
  assert.equal(t.card(2)?.brief, '2顺手');
  t.move([5, 0], [5, 9], [2], { MoveType: 27 });
  assert.match(t.card(2).detail, /你的手牌/);
  t.prefs.reveals = false;
  assert.equal(t.card(2), null);
  t.take();
  assert.equal(t.card()?.brief, '2顺手', 'hiding other hands preserves own annotations');
});

test('skill metadata uses readable, already available names, and tolerates late or unavailable tables', () => {
  let config;
  const names = sourceSkillNames({
    getConfigData: () => config,
    getClass(key) {
      assert.equal(key, 'Skill');
      return { GetInstance: id => id === 19 ? { ID: 19, Name: '送礼' } : { ID: 200, Name: '错误技能' } };
    },
  });
  assert.equal(names(18), '');
  assert.equal(names(19), '送礼');
  config = { root: { abbreviation: { field: [{ Long: 'id', Short: 'q' }, { Long: 'name', Short: 'x' }] },
    GameSpells: { spell: [{ q: 18, x: '仁德' }, { q: 21, x: '技能', H5_name: '<font>妙计</font>' }] } } };
  assert.equal(names(18), '仁德');
  assert.equal(names(21), '妙计');
  assert.equal(names(4), '顺手牵羊');
  assert.equal(sourceSkillNames({ getConfigData() { throw Error('unavailable'); } })(999), '');
});

test('公开展示覆盖转手座次，五谷不标发动者，失去后不沿用', () => {
  const t = table();
  t.take();
  assert.equal(t.card().compact, '2位');
  t.move([5, 0], [3], [1], { MoveType: 21, SpellID: 83, SrcSeatID: 5 });
  assert.equal(t.card().brief, '火攻');
  assert.equal(t.card().detail, '工具箱来源 · 火攻');
  assert.deepEqual(t.state.cards[1].locations, ['5:0']);
  t.move([5, 0], [2], [1], { MoveType: 4 });
  t.move([1], [5, 0], [1], { MoveType: 1 });
  assert.equal(t.card(), null);
  t.move([1], [3], [2], { SpellID: 6, SrcSeatID: 5 });
  t.move([3], [5, 0], [2], { SpellID: 6, SrcSeatID: 5 });
  assert.equal(t.card(2).brief, '五谷');
  assert.equal(t.card(2).detail, '工具箱来源 · 五谷丰登');
  t.move([5, 9], [5, 0], [3], { SpellID: 502, SrcSeatID: 5, MoveType: 11 });
  assert.equal(t.card(3).brief, '2缔盟');
  t.move([5, 0], [5, 0], [65535], { MoveType: 21, SpellID: 83 });
  assert.equal(t.card(3).brief, '2缔盟');
});

test('转手优先使用原持牌人已亮出的武将，不使用昵称或技能发动者', () => {
  const t = table();
  t.move([5, 9], [5, 0], [1], { SpellID: 4, MoveType: 8, SrcSeatID: 5 });
  const seat = { Index: 9, General: { CardName: '界诸葛亮' }, IsFaceUp: i => i === 0 };
  const describe = createSourceReader({ settings: { get: () => true }, game: {
    getSeatUIs: () => [{ seat: { Index: 5, General: { Name: '曹操', IsShow: true } } }, { seat }],
  } }, { 顺手牵羊: '顺手' });
  const card = () => describe(t.state, 1);
  assert.equal(card().brief, '界诸葛亮');
  assert.match(card().detail, /顺手牵羊.*2号位 界诸葛亮的手牌/);
  seat.IsFaceUp = () => false;
  assert.equal(card().brief, '2顺手');
  assert.doesNotMatch(card().detail, /诸葛亮/);
  seat.General2 = { Name: '周瑜' };
  seat.IsFaceUp = i => i === 1;
  assert.equal(card().brief, '周瑜');
  seat.IsFull = false;
  assert.equal(card().brief, '2顺手');
});
