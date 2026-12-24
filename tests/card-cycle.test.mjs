import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, reduce, cardsInZone, zoneKey, POSITION, deckComposition } from '../shared/plugins/cards/model.js';

function recording(deck = [1, 2, 3, 4, 5, 6]) {
  let seq = 0, state = initialState();
  const send = (type, payload = {}, sessionId = 'a') => {
    state = reduce(state, { seq: ++seq, type, payload, sessionId, at: seq * 100 });
    return state;
  };
  send('MsgGamePlayCardNtf', { CardList: deck });
  return { send, get state() { return state; } };
}
const transfer = (extra = {}) => ({ FromID: 255, FromZone: 1, FromPosition: POSITION.unknown,
  ToID: 1, ToZone: 5, ToPosition: POSITION.unknown, CardIDs: [1], CardCount: 1, MoveType: 1, SpellID: 0, ...extra });

test('a hidden gain from outside play cannot turn two removed 彩莲 into one opponent’s revealed hand', () => {
  const r = recording();
  const move = fields => r.send('PubGsCMoveCard', transfer(fields));
  r.send('toolbox:snapshot', { selfSeatId: 0, sceneName: 'RogueLike1v1Scene' });
  for (const id of [31272, 31273]) {
    move({ FromZone: 0, ToID: 0, ToZone: 6, SpellID: 4026, MoveType: 15, CardIDs: [id] });
    move({ FromID: 0, FromZone: 6, ToID: 255, ToZone: 0, MoveType: 4, CardIDs: [id] });
  }
  move({ FromZone: 0, ToID: 1, CardIDs: [], MoveType: 18 });
  const hand = r.state.zones[zoneKey(5, 1)];
  assert.equal(hand.count, 1);
  assert.deepEqual(cardsInZone(r.state, hand.key, 'all'), []);
  assert.deepEqual(cardsInZone(r.state, zoneKey(0)), [31272, 31273]);
  assert.equal(r.state.deckRemaining, 6);
});

test('outside endpoints never supply hidden identities, even on exact counts or via a temporary zone', () => {
  for (const endpoint of [0, 12]) {
    const r = recording();
    const move = fields => r.send('PubGsCMoveCard', transfer(fields));
    move({ ToZone: endpoint, ToID: 255, CardIDs: [1, 2], CardCount: 2 });
    move({ FromZone: endpoint, ToZone: 3, ToID: 255, CardIDs: [], CardCount: 2, MoveType: 15 });
    assert.deepEqual(r.state.moves.at(-1).ids, []);
    move({ FromZone: 3, ToID: 1, CardIDs: [], CardCount: 2, MoveType: 18 });
    move({ FromZone: endpoint, ToID: 1, CardIDs: [3], MoveType: 18 });
    assert.deepEqual(cardsInZone(r.state, zoneKey(5, 1), 'all'), [3]);
    assert.equal(r.state.zones[zoneKey(5, 1)].count, 3);
  }
});

test('hidden transfers out of equipment or discard never infer 彩莲, but ordinary equipment remains trackable', () => {
  for (const id of [31272, 31273, 31274]) {
    const r = recording();
    const move = fields => r.send('PubGsCMoveCard', transfer(fields));
    move({ FromZone: 0, ToZone: 6, ToID: 0, CardIDs: [id], SpellID: 4026, MoveType: 15 });
    move({ ToZone: 6, ToID: 0, CardIDs: [1], MoveType: 15 });
    move({ FromZone: 6, FromID: 0, CardIDs: [], MoveType: 18 });
    assert.deepEqual(cardsInZone(r.state, zoneKey(5, 1), 'all'), [1]);
    move({ FromZone: 6, FromID: 0, ToZone: 2, ToID: 255, CardIDs: [id], MoveType: 4 });
    move({ FromZone: 2, ToID: 1, CardIDs: [], MoveType: 18 });
    assert.deepEqual(cardsInZone(r.state, zoneKey(5, 1), 'all'), [1]);
    assert.deepEqual(r.state.moves.at(-1).ids, []);
    move({ FromZone: 0, ToZone: 6, ToID: 0, CardIDs: [id], SpellID: 4026, MoveType: 15 });
    assert.deepEqual(cardsInZone(r.state, zoneKey(6, 0)), [id]);
    move({ FromZone: 6, FromID: 0, CardIDs: [id], ToZone: 0, ToID: 255, MoveType: 4 });
    move({ ToZone: 6, ToID: 0, CardIDs: [2], MoveType: 15 });
    move({ FromZone: 6, FromID: 0, CardIDs: [], MoveType: 18 });
    assert.deepEqual(cardsInZone(r.state, zoneKey(5, 1)), [2]);
  }
});

test('reshuffle reopens only recycled identities in all groups until observed again', () => {
  for (const ToZone of [9, 1]) {
    const r = recording([1, 2, 3, 4]);
    const move = extra => r.send('PubGsCMoveCard', transfer(extra));
    move({ ToZone: 2, ToID: 255, CardIDs: [1, 2], CardCount: 2 });
    move({ CardIDs: [3] });
    move({ FromZone: 2, ToZone, ToID: 255, CardIDs: [], CardCount: 2, MoveType: 255 });
    assert.equal(r.state.cards[1].seen, true);
    for (const group of ['name', 'suit', 'number']) {
      const table = deckComposition(r.state, group, () => ({name:'闪', suit:2, number:6}));
      assert.equal(table.complete, true);
      assert.equal(table.unseen, 3);
      assert.deepEqual(table.rows[0].seenIds, [3]);
    }
    move({ CardIDs: [], ToID: 2 });
    assert.equal(deckComposition(r.state).seen, 1);
    r.send('PubGsCUseCard', {SeatID:2, CardID:1});
    assert.equal(deckComposition(r.state).seen, 2);
    move({ CardIDs: [2] });
    assert.equal(deckComposition(r.state).seen, 3);
  }
});
