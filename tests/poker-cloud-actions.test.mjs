import test from 'node:test';
import assert from 'node:assert/strict';
import { createPokerFixture } from './poker-cloud-table-fixture.mjs';
import { createTableObserver } from '../userscript/poker-cloud/table.mjs';

const index = low => ({ low, high: 0, unsigned: false });
const option = low => ({ opt_time: 15, opt_seat: 0, opt_index: index(low) });
const single = { kind: 'play', ids: [10300] };

function setup(t, options = {}) {
  const game = createPokerFixture();
  const events = [], calls = [];
  const { proxy, runtime } = game;
  const sender = function (request, body, ...rest) {
    assert.equal(this, proxy);
    calls.push([request, body, ...rest]);
    if (options.send) return options.send(request, body, game);
  };
  if (!options.missing) proxy.M = sender;
  let current, controls;
  const observer = createTableObserver(runtime, {
    automatic: options.manual ? undefined : match => current === match,
    onOpen(match, origin, receiver) { controls = receiver; current = match; },
    onEvent(type, data) { events.push({ type, data }); },
  });
  observer.sync();
  t.after(() => { observer.dispose(); runtime.scope.dispose(); });
  return { ...game, calls, events, observer, sender, get controls() { return controls; }, revoke() { current = null; } };
}

test('单局建议不修改发包方法，缺少原生发送接口不会发起动作', t => {
  const manual = setup(t, { manual: true });
  manual.opening();
  manual.turn();
  assert.equal(manual.controls, undefined);
  assert.equal(manual.proxy.M, manual.sender);
  assert.deepEqual(manual.calls, []);
  const missing = setup(t, { missing: true });
  missing.opening(); missing.turn();
  assert.equal(missing.controls.supported(), false);
  assert.equal(missing.controls.send(single, 'play', '0:5'), false);
  assert.deepEqual(missing.calls, []);
});

test('同一张原生桌按提示选将、确认、叫地主；过滤过期和不匹配的回执', t => {
  const f = setup(t);
  const { packet, calls, events } = f;
  packet(201000);
  packet(201021, { phase:101 });
  packet(201006, { ...option(1), general_ids:[8000,8001] });
  const { controls } = f;
  assert.equal(controls.supported(), true);
  assert.equal(controls.remainingMs('0:9'), 0);
  assert.ok(controls.remainingMs('0:1') > 500);
  const choice = { kind:'general', id:8001 };
  assert.equal(controls.send(choice,'general','0:2'), false);
  assert.equal(controls.send({ kind:'choose', id:8001 }, 'general','0:1'), false);
  assert.equal(controls.send(choice,'general','0:1'), true);
  assert.equal(controls.send(choice,'general','0:1'), false);
  assert.deepEqual(calls, [[201007,{ general_ids:[8001] }],[201010,{ general_ids:[8001] }]]);
  assert.ok(controls.read().pending);
  packet(201011, { req_msg: { general_ids:[8000] } });
  assert.ok(controls.read().pending);
  packet(201011, { req_msg: { general_ids:[8001] } });
  assert.ok(!controls.read().pending);
  assert.deepEqual(events.filter(e => e.type === 'ack').map(e => e.data.action), ['general']);
  packet(201021, { phase:103 });
  packet(201014, option(2));
  assert.equal(controls.send({ kind:'choose', id:1 },'bid','0:2'), true);
  assert.deepEqual(calls.at(-1), [201015,{ opt_index:index(2), grab:1 }]);
  packet(201016, { req_msg:{ opt_index:index(1) } });
  assert.ok(controls.read().pending);
  packet(201016, { req_msg:{ opt_index:index(2) }, result_id:12 });
  assert.equal(events.at(-1).data.accepted, false);
  assert.equal(controls.send({ kind:'choose', id:0 },'bid','0:2'), false);
  assert.equal(calls.length, 3);
});

test('本人回合只提交一次实体牌并等待广播，跟牌时才可不出', t => {
  const f = setup(t);
  f.opening(); f.turn();
  const { controls, packet, calls } = f;
  assert.equal(controls.can('play','0:5'), true);
  assert.equal(controls.send({kind:'play',ids:[10300,10300]},'play','0:5'), false);
  assert.equal(controls.send(single,'play','0:5'), true);
  assert.deepEqual(calls, [[201002,{ opt_index:index(5), putCards:[{card_id:10300,spell_num:0,spell_suit:0}] }]]);
  packet(201003,{ req_msg: { opt_index:index(5) } });
  assert.equal(controls.send(single,'play','0:5'), false);
  const cards = [{card_id:40700}];
  packet(201004, { seat_id:1, put_typ:1, put_score:7, cards });
  f.turn({ ...option(6), predecessor_seat_id:1, predecessor_typ:1, predecessor_score:7, predecessor_cards:cards });
  assert.equal(controls.send({kind:'pass'}, 'play','0:6'), true);
  assert.deepEqual(calls.at(-1), [201023,{ opt_index:index(6) }]);
  assert.equal(calls.length, 2);
});

test('技能草稿在本地建立，只提交一次合法的技能发包', t => {
  const f = setup(t);
  f.opening();
  f.packet(201013, { notify_generals:[{seat_id:0, generals:[{id:8020,skills:[21]}]}] });
  f.turn();
  const { controls } = f;
  assert.ok(controls.preview(21).cards.some(c => c.id === 10300));
  assert.equal(controls.send({kind:'skill', skill:21, boost:8, ids:[10300]},'play','0:5'), true);
  assert.equal(f.calls.length, 1);
  const [id, body] = f.calls[0];
  assert.equal(id, 201027);
  assert.equal(body.spell_id, 21);
  assert.deepEqual(body.opt_index, index(5));
  assert.equal(body.putCards[0].card_id, 10300);
  assert.equal(body.putCards[0].spell_num, 11);
  f.packet(201029, { seat:0, spell_id:21, is_use:true });
  assert.ok(!controls.read().pending);
});

test('受邀技能可主动取消，明牌选择维持不加倍，错席不响应', t => {
  const f = setup(t);
  f.opening();
  const { controls, packet, calls } = f;
  const show = {opt_type:6, options:[0,1]};
  packet(201030, { ...option(4), ...show, opt_seat:1 });
  assert.equal(controls.can('skill','0:4'), false);
  packet(201030, { ...option(5), ...show });
  assert.equal(controls.send({kind:'choose', id:0}, 'skill','0:5'), true);
  assert.deepEqual(calls.at(-1), [201031,{opt_index:index(5),options:[0],opt_type:6}]);
  packet(201032, { req_msg:{opt_index:index(5)} });
  packet(201030, { ...option(6), opt_type:1, data_use_skill:{ spell_id:4 } });
  assert.equal(controls.send({kind:'cancel'}, 'skill','0:6'), true);
  assert.deepEqual(calls.at(-1), [201023,{opt_index:index(6)}]);
  assert.equal(calls.length,2);
});

test('质疑按原生名单发给指定席位，单人触发技能仍按操作席位判断', t => {
  const f = setup(t);
  f.opening();
  const { controls, packet, calls } = f;
  const challenge = { opt_type:3, spell_id:29 };
  packet(201030, { ...option(4), ...challenge, opt_seat_list:[1,2] });
  assert.equal(controls.can('skill','0:4'), false);
  packet(201030, { ...option(5), opt_type:1, data_use_skill:{spell_id:4}, opt_seat:1, opt_seat_list:[0] });
  assert.equal(controls.can('skill','0:5'), false);
  packet(201030, { ...option(6), ...challenge, opt_seat:1, opt_seat_list:[0,2] });
  assert.equal(controls.send({kind:'cancel'}, 'skill','0:6'), true);
  assert.deepEqual(calls, [[201023,{opt_index:index(6)}]]);
});

test('主动技能使用匿名席位选目标，迟到的其他技能回执不能关闭询问', t => {
  const f = setup(t);
  f.opening(); f.turn();
  const { controls, packet, calls } = f;
  const preview = controls.preview(1);
  assert.deepEqual(preview.targets, [1, 2]);
  const ids = [preview.cards[0].id];
  assert.equal(controls.send({kind:'active', skill:1, ids, target:1}, 'play', '0:5'), true);
  assert.equal(calls[0][0], 201027);
  assert.deepEqual(calls[0][1].targets, [1]);
  assert.deepEqual(calls[0][1].cards, ids);
  for (const req_msg of [{ opt_index:index(4) }, { opt_index:{low:5} }, { spell_id:3 }]) {
    packet(201028, { req_msg });
    assert.ok(controls.read().pending);
  }
  packet(201028, { req_msg:{ opt_index:index(5), spell_id:1 } });
  assert.ok(!controls.read().pending);
  packet(201030, { ...option(6), opt_type:1, data_use_skill:{ spell_id:12 }, targets:[1,2] });
  assert.deepEqual(controls.read().decision.options.map(o => o.id), [1,2]);
  assert.equal(controls.send({kind:'target',id:2}, 'skill', '0:6'), true);
  assert.deepEqual(calls[1][1].targets, [2]);
});

test('未公开的技能牌只能按暗牌位置操作，牌号不泄露给界面或模型', t => {
  const f = setup(t);
  f.opening();
  const { controls, packet, calls } = f;
  packet(201030, { ...option(5), opt_type:2, spell_id:11, data_cards:[{card_id:41000},{card_id:41100}] });
  const cards = controls.read().decision.cards;
  assert.ok(cards.every(c => c.hidden));
  assert.doesNotMatch(JSON.stringify([controls.read(),f.events]), /41000|41100/);
  assert.equal(controls.send({kind:'cards',ids:cards.map(c=>c.id)}, 'skill', '0:5'), true);
  assert.deepEqual(calls, [[201031,{opt_index:index(5),options:[41000,41100]}]]);
});

test('癞子仅使用新鲜的本方手牌与合法声明点数', t => {
  const f = setup(t);
  f.opening();
  f.packet(201025, { from_zone_info:{ zone_type:201, seat_id:0 }, spell_id:18,
    card_ids:[{card_id:10300, wild_spell_id:18}] });
  f.turn();
  assert.equal(f.controls.send({ kind:'play', ids:[10300,10400], wildRank:4 }, 'play', '0:5'), true);
  assert.deepEqual(f.calls[0][1].putCards, [
    {card_id:10300,spell_num:0,spell_suit:0,wild_num:4},
    {card_id:10400,spell_num:0,spell_suit:0},
  ]);
});

test('观战、换号、离桌、重连、托管、手选与过期均不能使用已有的操作权限', t => {
  const changes = [
    f => f.revoke(),
    f => { f.runtime.game.CurrentPlayer.ClientId++; },
    f => { f.runtime.game.IsViewerOrReplay = () => true; },
    f => { f.runtime.game.CanOperationInGame = () => false; },
    f => { f.runtime.game.SelfSeat = { IsAiControl:true }; },
    f => { f.runtime.game.PokerCardSelector = { SelectedCards:[{}] }; },
    f => { f.runtime.game.LastRequestPlayCardMsg = { SeatID:0, OptIndex:index(6) }; },
    f => { f.runtime.game.LastRequestPlayCardMsg = { SeatID:1, OptIndex:index(5) }; },
    f => { f.room.TabbleSeatInfos.datum[0].ClientId++; },
    f => { f.room.IsGameStart = false; },
    f => { f.room.IsReconnected = true; },
    f => { f.proxy.ConnId++; },
    f => { f.proxy.CacheStarted = true; },
    f => { f.proxy.IsOffline = true; },
    f => { f.scene.SceneName = 'HallScene'; },
    f => f.packet(201026, { state_list:[{ seat:0,is_trust:true }] }),
    f => f.packet(201035),
    f => f.packet(201022),
    f => f.turn({ ...option(6) }),
    f => f.observer.dispose(),
  ];
  for (const change of changes) {
    const f = setup(t);
    f.opening(); f.turn();
    const controls = f.controls;
    change(f);
    assert.equal(controls.send(single, 'play','0:5'), false, String(change));
    assert.deepEqual(f.calls, []);
  }
});

test('原生操作抢先时停止接管，原方法参数、返回值和清理不受影响', t => {
  const f = setup(t, { send: () => 19 });
  f.opening(); f.turn();
  assert.equal(f.proxy.M(201002, { opt_index:index(5) }, true), 19);
  assert.equal(f.controls.send(single,'play','0:5'), false);
  assert.equal(f.events.at(-1).type, 'manual-operation');
  assert.deepEqual(f.calls, [[201002,{opt_index:index(5)},true]]);
  f.observer.dispose();
  assert.equal(f.proxy.M, f.sender);
});

test('发送方法报错时该询问不重发，发送过程中撤销权限不再确认选将', t => {
  const f = setup(t, { send(){ throw Error('unknown outcome'); } });
  f.opening(); f.turn();
  assert.equal(f.controls.send(single,'play','0:5'), false);
  assert.equal(f.controls.send(single,'play','0:5'), false);
  assert.equal(f.calls.length, 1);
  const g = setup(t, { send(){ g.revoke(); } });
  g.packet(201000);
  g.packet(201006, {...option(1), general_ids:[8001]});
  assert.equal(g.controls.send({kind:'general',id:8001}, 'general','0:1'), false);
  assert.deepEqual(g.calls, [[201007,{general_ids:[8001]}]]);
});
