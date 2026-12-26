import assert from 'node:assert/strict';
import test from 'node:test';
import { createPokerFixture } from './poker-cloud-table-fixture.mjs';
import { createTableObserver, readPokerAccount } from '../userscript/poker-cloud/table.mjs';
import { modelObservation, recordedTurn } from '../shared/plugins/poker-lobby/live/model-view.js';

function observe(t, configure) {
  const fixture = createPokerFixture();
  const { runtime } = fixture;
  configure?.(fixture);
  const events = [], matches = [], reasons = [];
  const observer = createTableObserver(runtime, {
    onOpen(match) { matches.push(match); events.push({ type: 'open' }); },
    onEvent(type, data, state) { events.push({ type, data, state }); },
    onClose(reason) { reasons.push(reason); },
  });
  observer.sync();
  t.after(() => { observer.dispose(); runtime.scope.dispose(); });
  return { ...fixture, observer, events, matches, reasons };
}

test('原生开局、三席发牌及叫抢后同步首出，重复 prompt 不续期，托管只记不推', t => {
  const { opening, turn, observer, events, matches, packet, reasons } = observe(t);
  opening();
  turn();
  assert.deepEqual(reasons, []);
  assert.deepEqual(events.slice(0, 2).map(e => e.type), ['open', 'start']);
  assert.deepEqual(matches, [{
    account: '12345678', tableId: 217507788, selfSeat: 0,
    seats: [0, 1, 2].map(id => ({ id, clientId: 12345678 + id })),
  }]);
  assert.equal(events.find(e => e.type === 'hand').data.cards.length, 17);
  const prompt = events.find(e => e.type === 'turn');
  const input = modelObservation(prompt.state);
  assert.equal(prompt.state.adviceTurn.key, '0:5');
  assert.deepEqual(input.counts, [20, 17, 17]);
  assert.deepEqual(input.heroes, [1, 2, 3]);
  assert.equal(input.seat, 0);
  assert.equal(input.landlord, 0);
  assert.equal(input.hand.length, 20);
  assert.equal(input.previous, null);
  assert.equal(input.canPass, false);
  assert.ok(observer.remainingMs() > 0);
  turn({ opt_time: 100 });
  assert.ok(observer.remainingMs() <= 15000);
  assert.equal(events.filter(e => e.type === 'turn').length, 1);
  packet(201026, { state_list: [{ seat: 0, is_trust: true }] });
  assert.equal(modelObservation(observer.view()), null);
  assert.deepEqual(recordedTurn(observer.view(), prompt.data), input);
  packet(201026, { state_list: [{ seat: 0, is_trust: false }] });
  packet(201003, { req_msg: { opt_index: { low: 3, high: 0 } } });
  assert.ok(modelObservation(observer.view()));
  packet(201003, { req_msg: { opt_index: { low: 5, high: 0 } } });
  assert.equal(modelObservation(observer.view()), null);
  assert.equal(observer.remainingMs(), 0);
});

test('只接受有公开出牌证明的跟牌，隐藏手牌与昵称不进入投影', t => {
  const { opening, turn, packet, observer, events, matches } = observe(t, ({ room }) => {
    room.TabbleSeatInfos.datum[1].Nickname = 'PRIVATE_NAME';
  });
  opening();
  const hidden = [{ card_id: 41300 }];
  packet(201025, { from_zone_info: { zone_type: 201, seat_id: 1 }, is_all: true, card_ids: hidden });
  packet(201005, { from_zone_info: { zone_type: 101 }, to_zone_info: { zone_type: 201, seat_id: 1 }, card_ids: hidden, card_num: 1 });
  const previous = { predecessor_seat_id: 1, predecessor_typ: 1, predecessor_score: 10013, predecessor_cards: hidden };
  turn(previous);
  assert.equal(modelObservation(observer.view()), null);
  packet(201004, { seat_id: 1, hide_put: true, put_typ: 1, put_score: 10013, cards: hidden });
  turn({ ...previous, opt_index: { low: 6, high: 0 } });
  assert.equal(modelObservation(observer.view()), null);
  assert.doesNotMatch(JSON.stringify([matches, events]), /PRIVATE_NAME|41300/);
  const cards = [{ card_id: 41200 }];
  packet(201004, { seat_id: 1, put_typ: 1, put_score: 10012, cards });
  turn({ ...previous, predecessor_score: 10012, predecessor_cards: cards, opt_index: { low: 7, high: 0 } });
  const input = modelObservation(observer.view());
  assert.equal(input.canPass, true);
  assert.equal(input.previousSeat, 1);
  assert.equal(input.previous.cards[0].id, 41200);
});

test('断线快照、换号、离桌、换代理均清空，不从中途开启', t => {
  const { runtime, observer, proxy, room, opening, turn, packet, matches, reasons } = observe(t);
  turn();
  assert.equal(observer.view(), null);
  opening();
  packet(201035, { base_data: { table_id: 217507788, model_id: 175, sec_id: 2 } });
  turn();
  assert.equal(matches.length, 1);
  assert.equal(observer.view(), null);
  assert.equal(reasons.at(-1), 'reconnect');
  opening();
  runtime.game.CurrentPlayer.ClientId = 9999;
  observer.sync();
  assert.equal(observer.view(), null);
  runtime.game.CurrentPlayer.ClientId = 12345678;
  opening();
  room.emit('LEAVE_TABLE_EVENT');
  assert.equal(observer.view(), null);
  opening();
  proxy.ConnId++;
  observer.sync();
  assert.equal(observer.view(), null);
  observer.dispose();
  assert.equal(proxy.count(201000), 0);
  assert.equal(proxy.count('ClientLoginRep'), 0);
  assert.equal(runtime.dispatcher.count('EXECUTE_SWITCH_SCENE'), 0);
  opening();
  assert.equal(matches.length, 4);
});

test('对局结束后接收同桌两种结算，只保留自己的结果和录像编号', t => {
  const { packet, opening, proxy, room, events, observer } = observe(t);
  opening();
  packet(201022);
  room.TableId = 0;
  room.emit('LEAVE_TABLE_EVENT');
  assert.equal(observer.view(), null);
  packet(108023, { gamemodel: 47, table_id: 999, game_results: [{ seat_id: 0, result: 1 }] });
  proxy.emit(21228, { Protocol: { Id: 21228, GameModel: 47, TableID: 217507788,
    Players: [{ SeatID: 0, Result: 1, Param1: 200 }, { SeatID: 1, Result: 0, Nickname: 'PRIVATE_NAME' }] } });
  packet(108023, { gamemodel: 47, table_id: 217507788, game_id: '18446744073709551614', game_results: [
    { seat_id: 0, result: 1, param1: 200, token: 'PRIVATE_TOKEN' }, { seat_id: 1, result: 0, token: 'PRIVATE_OTHER' },
  ] });
  const settled = events.filter(e => e.type === 'end' && e.data.settled);
  assert.equal(settled.length, 2);
  assert.equal(settled[0].data.player.beans, 200);
  assert.equal(settled[1].data.settlement.raw.game_id, '18446744073709551614');
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE_/);
});

test('拒绝跨模式、观战、录像、非原生桌和席位冲突', t => {
  for (const change of [
    f => { f.runtime.game.GetModeType = () => 10; },
    f => { f.runtime.game.GetGroupID = () => 1; },
    f => { f.runtime.game.IsViewer = true; },
    f => { f.scene.IsReplay = true; },
    f => { f.scene.SceneName = 'HallScene'; },
    f => { f.runtime.game.SelfSeatIndex = 1; },
    f => { f.room.TableId = 0; },
    f => { f.room.TableId = 7788; },
    f => { f.room.TableId = 217500000; },
    f => { f.room.TableId = 217600000; },
    f => { f.proxy.ConnectedSucess1 = false; },
  ]) {
    const { opening, turn, matches, observer } = observe(t, change);
    opening();
    turn();
    assert.equal(matches.length, 0, String(change));
    assert.equal(observer.view(), null);
  }
});

test('大厅账号取十进制并校验当前身份', () => {
  const { runtime, proxy } = createPokerFixture();
  runtime.game.CurrentPlayer.ClientId = '00012345678';
  assert.equal(readPokerAccount(runtime), '12345678');
  runtime.adapter.getSelf = () => ({ ClientId: 1212 });
  assert.equal(readPokerAccount(runtime), '');
  proxy.ConnectedSucess1 = false;
  runtime.adapter.getSelf = () => runtime.game.CurrentPlayer;
  assert.equal(readPokerAccount(runtime), '');
  runtime.scope.dispose();
});

test('进入原生牌桌之前的开局需等当前场景完成切换，再接选将与发牌', t => {
  const { opening, turn, runtime, matches, proxy, scene, room, observer, packet } = observe(t);
  scene.SceneName = 'HallScene';
  packet(201000, { base_score: 30 });
  assert.equal(matches.length, 0);
  scene.SceneName = 'PokerTableGameScene';
  observer.sync();
  assert.equal(matches[0].room, room);
  assert.equal(observer.view().score, 30);
  proxy.emit('CsClientReconnectinfoNtf');
  assert.equal(observer.view(), null);
  opening();
  turn();
  assert.ok(modelObservation(observer.view()));
  runtime.scope.dispose();
  assert.equal(proxy.count(201000), 0);
  assert.equal(observer.view(), null);
});

test('数字注册不依赖解码对象重复携带 Id，三席可由 21208 验证', t => {
  const { proxy, room, runtime, observer, matches, events } = observe(t, ({ room, runtime }) => {
    room.TabbleSeatInfos.datum = [];
    runtime.game.SeatInfos = [];
    runtime.game.SelfSeatIndex = 2;
    runtime.game.CurrentPlayer.ClientId = 12345680;
  });
  proxy.emit('GsCModifyUserseatNtf', { Protocol: {
    Id: 21208, IsGameStart: true, Infos: [2, 1, 0].map(SeatID => ({ SeatID, ClientID: 12345678 + SeatID })),
  } });
  proxy.emit(201000, { Protocol: { Data: { ProtoObj: {} } } });
  assert.equal(matches[0].selfSeat, 2);
  assert.equal(matches[0].account, '12345680');
  assert.equal(matches[0].room, room);
  proxy.emit(201021, { Protocol: { Id: 201004, Data: { ProtoObj: { phase: 202 } } } });
  assert.equal(observer.view().phase, null);
  proxy.emit(201021, { Protocol: { Data: { ProtoObj: { phase: 101 } } } });
  assert.equal(observer.view().phase, 101);
  assert.deepEqual(events.filter(e => e.type === 'phase').map(e => e.data.phase), [101]);
  runtime.scope.dispose();
});

test('只提供 Laya 命名派发时保留原有事件语义，移除后还原', t => {
  const calls = [];
  function nativeEvent(type, payload, ...rest) {
    calls.push({ owner: this, type, payload, rest });
    return true;
  }
  const { observer, matches, proxy, room } = observe(t, ({ runtime, scene, room, proxy }) => {
    delete runtime.classes.TableScene;
    delete scene.rc;
    proxy._events = { ClientTableinfoRep: [{ caller: room }] };
    delete proxy.AddEventListener;
    delete proxy.RemoveEventListener;
    proxy.event = nativeEvent;
  });
  const packet = { Protocol: { Data: { ProtoObj: { base_score: 35 } } } };
  assert.ok(proxy.event('decodeMsgGameStart', packet, 1, 2));
  assert.equal(calls[0].owner, proxy);
  assert.equal(calls[0].payload, packet);
  assert.deepEqual(calls[0].rest, [1, 2]);
  assert.equal(matches[0].room, room);
  assert.equal(observer.view().score, 35);
  proxy.event('phase', { Protocol: { Id: 201021, ProtoObj: { phase: 101 } } });
  assert.equal(observer.view().phase, 101);
  proxy.event('decodeMsgGameSnap', { Protocol: { ProtoObj: {} } });
  assert.equal(observer.view(), null);
  observer.dispose();
  assert.equal(proxy.event, nativeEvent);
  assert.equal(calls.length, 3);
});

test('技能资格、次数与必须打出的卡在同一次出牌提示前生效', t => {
  const { opening, turn, packet, events, observer } = observe(t);
  opening();
  packet(201013, { notify_generals: [{ seat_id: 0, generals: [{ id: 8020, skills: [21] }] }] });
  turn();
  assert.deepEqual(modelObservation(events.find(e => e.type === 'turn').state).allowedSkills, [21]);
  packet(201034, { datas: [{ seat_id: 0, skillCnts: [{ k: 21, v: 2 }], skillDatas: [{ skill: 100022, datas: [10300] }] }] });
  const input = modelObservation(observer.view());
  assert.deepEqual(input.allowedSkills, []);
  assert.equal(input.uses, 2);
  assert.equal(input.requiredCardId, 10300);
  packet(201030, { opt_type: 1, opt_seat: 0, opt_index: { low: 9, high: 0 }, opt_time: 10 });
  assert.equal(modelObservation(observer.view()), null);
});

test('本人的操作过期后不再接受推理', async t => {
  const { opening, turn, events, observer } = observe(t);
  opening();
  turn({ opt_time: 1 });
  assert.ok(modelObservation(observer.view()));
  await new Promise(resolve => setTimeout(resolve, 1030));
  assert.equal(observer.remainingMs(), 0);
  assert.equal(modelObservation(observer.view()), null);
  assert.ok(events.some(event => event.type === 'prompt-expired' && event.data.optionKey === '0:5'));
});
