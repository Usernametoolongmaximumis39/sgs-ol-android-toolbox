import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { initialState, reduce, yichengDisplayCards, zoneKey } from '../shared/plugins/cards/model.js';

const { outputFiles: [bundle] } = await build({
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  entryPoints: ['userscript/cards/packets.mjs'], alias: { '@toolbox/src': './shared' },
  platform: 'node', format: 'esm', bundle: true, write: false,
});
const { projectCardMessage } = await import('data:text/javascript;base64,' + Buffer.from(bundle.contents).toString('base64'));

function game() {
  let state = initialState();
  const send = (type, packet) => state = reduce(state, { type, payload: projectCardMessage(type, packet) });
  const move = (spellId, fromZone, toZone, data, extra = {}) => send('PubGsCMoveCard', {
    Protocol: { CardIDs: [], Data: { ProtoObj: { spellId, fromZone, toZone, data, cardCnt: data.length,
      srcSeatId: 0, typeMove: 15, ...extra } } },
  });
  send('MsgGamePlayCardNtf', { data: [1, 2, 3, 4, 5, 6, 7, 8, 9] });
  state = reduce(state, { type: 'toolbox:snapshot', payload: { selfSeatId: 0 } });
  send('decodeGameDealPileTopCardList', { is_resume: true, list_card_id: [1, 2, 3, 4, 5] });
  return { send, move, get state() { return state; }, get top() { return state.zones[zoneKey(1)].top; } };
}

test('移牌兼容重制版的裸消息与多层封装，保留零值与有效的解码结果', () => {
  const raw = { typeMove: 6, cardCnt: 2, data: new Uint16Array([2, 1]), srcSeatId: 0, fromPosition: 0 };
  for (const packet of [raw, { Data: { ProtoObj: raw } }, { protocol: { protoObj: raw } },
    { data: { msg: raw } }, { Protocol: { data: [], CardIDs: [], ProtoObj: raw } }]) {
    assert.deepEqual(projectCardMessage('PubGsCMoveCard', packet),
      { MoveType: 6, CardCount: 2, CardIDs: [2, 1], SrcSeatID: 0, FromPosition: 0 });
  }
  assert.deepEqual(projectCardMessage('PubGsCMoveCard', { CardIDs: [9], ProtoObj: raw }).CardIDs, [9]);
  const cycle = { data: {} };
  cycle.data.msg = cycle;
  assert.deepEqual(projectCardMessage('PubGsCMoveCard', cycle), {});
  assert.throws(() => projectCardMessage('PubGsCMoveCard', { data: Array(2049).fill(1) }));
  assert.deepEqual(projectCardMessage('PubGsCMoveCard', { is_send: true, data: [3] }), { isSend: true });
  assert.deepEqual(projectCardMessage('GsCUpdateRoleDataExNtf', { Protocol: { ProtoObj: {
    seat_id: 0, data: [1, 0], id: 7178, bspell: true } } }),
    { SeatID: 0, Datas: [1, 0], DataID: 7178, IsSpell: true });
});

test('易城展示与实际牌堆分开，转移确认后才按换序回顶', () => {
  const g = game();
  g.move(3440, 1, 3, [1, 2], { typeMove: 21, fromPosition: 0 });
  assert.equal(g.state.deckRemaining, 9);
  assert.deepEqual(yichengDisplayCards(g.state), []);
  g.move(3440, 1, 3, [1, 2], { typeMove: 6, fromPosition: 0 });
  g.send('MsgClientOperateInGameNtf', { protocol: { protoObj: { uType: 0, uParam: 9, uSrcSeatId: 0, data: [2, 1] } } });
  assert.deepEqual(yichengDisplayCards(g.state), [1, 2]);
  assert.deepEqual(g.top, [3, 4, 5]);
  g.move(3440, 3, 1, [], { cardCnt: 2, toPosition: 0 });
  assert.deepEqual(g.top, [2, 1, 3, 4, 5]);
  assert.deepEqual(yichengDisplayCards(g.state), []);
});

test('罪论按拖动结果回顶，濯名只消耗一张，重连后清除牌序', () => {
  const g = game();
  g.move(818, 1, 3, [1, 2, 3], { typeMove: 6, fromPosition: 0 });
  g.send('GsCRoleOptTargetNtf', { data: { spell_id: 818, spell_caster_seat: 0, opt_type: 29, param: 1, datas: [1, 2, 3] } });
  for (const data of [[0, 1, 1], [2, 3, 2], [0]]) {
    g.send('CGsRoleSpellOptRep', { spell_id: 0, seat_id: 0, opt_type: 12, data });
  }
  g.move(818, 3, 5, [3], { toId: 0 });
  g.move(818, 3, 1, [0, 65535], { toPosition: 0 });
  assert.deepEqual(g.top, [2, 1, 4, 5]);
  g.move(3912, 1, 5, [], { toId: 0, typeMove: 1, cardCnt: 1 });
  assert.deepEqual(g.top, [1, 4, 5]);
  assert.deepEqual(g.state.cards[2].locations, [zoneKey(5, 0)]);
  g.send('MsgReconnectGame', {});
  assert.equal(g.state.zones[zoneKey(1)], undefined);
});

test('巧织只依据已亮出的两张和公开弃牌确认所得明牌', () => {
  const g = game();
  g.move(3544, 1, 8, [1, 2], { srcSeatId: 1, toZoneParam: 3544, typeMove: 6 });
  g.move(3544, 8, 5, [65535], { srcSeatId: 1, fromZoneParam: 3544, toId: 1 });
  assert.notDeepEqual(g.state.cards[2].locations, [zoneKey(5, 1)]);
  g.move(3544, 8, 2, [1], { srcSeatId: 1, fromZoneParam: 3544 });
  assert.deepEqual(g.state.discardTurn, [1]);
  assert.deepEqual(g.state.cards[2].locations, [zoneKey(5, 1)]);
  assert.equal(g.state.cards[65535], undefined);
});

test('观虚按摸牌顺序记顶，诫厉展示部分明牌时不抹去其他已知手牌', () => {
  const g = game();
  g.send('GsCRoleOptTargetNtf', { spell_id: 987, spell_caster_seat: 0, target_seat_id: 1,
    opt_type: 29, param: 1, datas: [3, 2, 1, 2, 3, 8, 9] });
  assert.deepEqual(g.top, [3, 2, 1, 4, 5]);
  g.send('GsCRoleOptTargetNtf', { spell_id: 3483, spell_caster_seat: 0, target_seat_id: 1,
    opt_type: 28, param: 1, datas: [2, 1, 3, 2, 8] });
  assert.deepEqual(g.top, [3, 2, 1, 4, 5]);
  assert.deepEqual(g.state.cards[9].locations, [zoneKey(5, 1)]);
});

test('观骨只把牌堆目标的三元组牌号按顺序记为牌顶', () => {
  const g = game();
  g.send('GsCRoleOptTargetNtf', { spell_id: 3266, spell_caster_seat: 0, target_seat_id: 255,
    opt_type: 29, param: 0, datas: [0, 3, 8, 0, 2, 9, 0] });
  assert.deepEqual(g.top.slice(0, 2), [3, 2]);
});
