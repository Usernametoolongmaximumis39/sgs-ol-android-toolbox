import test from 'node:test';
import assert from 'node:assert/strict';
import { ResourceScope } from '../shared/core/resources.js';
import { createPilot } from '../userscript/poker-cloud/pilot.mjs';
import { auctionEstimate, openingBid, pickOpening } from '../shared/plugins/poker-lobby/live/opening-model.js';
import { checkedModelPlay } from '../shared/plugins/poker-lobby/live/model-autoplay.js';
import { PROTOCOL } from '../shared/plugins/poker-lobby/live/transport.js';
import { createTableObserver } from '../userscript/poker-cloud/table.mjs';
import { createPokerFixture } from './poker-cloud-table-fixture.mjs';

const deal = () => Array.from({ length:17 }, (_,i) => ({
  id: (1 + Math.floor(i / 13)) * 10000 + (3 + i % 13) * 100, suit:1 + Math.floor(i / 13), rank:3 + i % 13,
}));
function table() {
  return {
    selected:new Set(), canPass:false, completeHand:true, hand:deal(), selfSeat:0, turnSeat:0, phase:202,
    adviceTurn:{ key:'turn1', reference:null }, history:[], skills:[],
    seats:[0,1,2].map(id => ({ id, role:id ? 3 : 1, generalId:8000+id, showSeat:id,
      count:17, skillUses:{}, skillStates:[], visibleHand:[] })),
  };
}
function single(input) {
  const card = input.hand[0];
  return { move:{ type:1, score:card.rank, rank:card.rank, cards:[card] } };
}
function fixture(t, { decide = single, send, can = () => true, remaining = 10000 } = {}) {
  const scope = new ResourceScope(), view = table(), calls = [], sent = [], notes = [], stops = [];
  const proxy = { ConnId:12, ConnectedSucess1:true };
  const ctx = { scope, native:{ account:() => ({id:'1234'}) }, game:{ getServerProxy:() => proxy } };
  const controls = {
    read:() => view, can, remainingMs:() => remaining, preview:() => null,
    send(plan,kind,key) {
      sent.push({plan,kind,key});
      return send ? send(plan,kind,key) : true;
    },
  };
  const cloud = { async decide(signal,input,budget) {
    calls.push({signal,input,budget});
    return decide(input);
  } };
  const pilot = createPilot({ctx,controls,cloud,current:() => true,notify:message => notes.push(message),stop:r => stops.push(r)});
  t.after(() => scope.dispose());
  const start = () => pilot.update(view);
  const tick = async ms => {
    t.mock.timers.tick(ms);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };
  return { scope, ctx, proxy, view, calls, sent, notes, stops, pilot, start, tick, controls };
}
function mock(t) { t.mock.timers.enable({ apis:['setTimeout','Date'], now:100000 }); }

test('the native state and transport accept selected general, bid and play through the same controls', async t => {
  mock(t);
  const {proxy,opening,turn,runtime,packet} = createPokerFixture();
  const scope = runtime.scope;
  t.after(() => scope.dispose());
  const packets = [], requests = [], stops = [];
  for (const id of Object.values(PROTOCOL)) proxy.on(id, scope, packet => packets.push([id,packet.Protocol.Data.ProtoObj]));
  opening(); turn();
  for (const id of Object.values(PROTOCOL)) proxy.off(id,scope);
  const current = () => !scope.closed;
  proxy.M = (id, body) => { requests.push([id,body]); return true; };
  let pilot;
  const observer = createTableObserver(runtime, {
    automatic: current,
    onOpen(match, origin, controls) {
      const ctx = {scope,game:{getServerProxy:()=>proxy},native:{account:()=>({id:match.account})}};
      pilot = createPilot({ctx, controls, cloud:{decide:async (signal,input) => single(input)},current,
        notify:()=>{},stop:message => stops.push(message)});
    },
    onEvent(type,data,view) { pilot.update(view,type,data); },
  });
  observer.sync();
  for (const [id,data] of packets) {
    packet(id,data);
    t.mock.timers.tick(0);
    await Promise.resolve();
    if (id === PROTOCOL.generalOptions || id === PROTOCOL.bidTurn && data.opt_seat === 0 || id === PROTOCOL.turn) {
      t.mock.timers.tick(851);
      // While a command is pending, draft selections are our own.
      pilot.update(observer.view());
      t.mock.timers.tick(0);
      const ack = id === PROTOCOL.generalOptions ? PROTOCOL.generalReply :
        id === PROTOCOL.bidTurn ? PROTOCOL.bidReply : PROTOCOL.playReply;
      packet(ack,{result_id:0});
      t.mock.timers.tick(0);
    }
  }
  assert.deepEqual(stops,[]);
  assert.deepEqual(requests.map(([id])=>id),[201007,201010,201015,201002]);
  assert.deepEqual(requests[0][1].general_ids,requests[1][1].general_ids);
  assert.equal(requests[3][1].putCards.length,1);
  assert.equal(pilot.metrics().plays,1);
  assert.equal(pilot.metrics().total,3);
});

test('the embedded opening policy works without Web Base64 and rejects partial, duplicate or wildcard hands', () => {
  const hand = deal();
  const saved = globalThis.atob;
  try {
    globalThis.atob = undefined;
    assert.equal(pickOpening([8000,8001,8002]),8002);
    assert.equal(pickOpening([8000,8001,8000]),null);
    assert.ok(Math.abs(auctionEstimate(8000,hand).lord - 0.2826396286045949) < 1e-9);
    assert.equal(openingBid(8000,hand,true),false);
    assert.equal(openingBid(8000,hand.slice(1),false),null);
    assert.equal(openingBid(8000,[hand[1],...hand.slice(1)],false),null);
    assert.equal(openingBid(8000,[{...hand[0], wildSkill:1},...hand.slice(1)],true),null);
  } finally { globalThis.atob = saved; }
});

test('opening, bids, a reveal dialog and a legal cloud play consume each prompt exactly once', async t => {
  mock(t);
  const { view, pilot, start, tick, sent, calls, stops } = fixture(t);
  const ask = async (phase, decision) => {
    view.phase = phase;
    view.decision = decision;
    start(); start();
    await tick(0);
    await tick(851);
    start();
    await tick(1000);
  };
  view.adviceTurn = null;
  await ask(101,{ kind:'general', key:'choose', options:[8000,8001,8002].map(id => ({id})) });
  view.bidding = {seat:0,grab:false};
  await ask(103,{ kind:'bid', key:'bid1', options:[{id:0,label:'不叫'},{id:1,label:'叫地主'}] });
  view.bidding.grab = true;
  await ask(103,{ kind:'bid', key:'bid2', options:[{id:0,label:'不抢'},{id:1,label:'抢地主'}] });
  await ask(104,{ kind:'skill-choice', key:'reveal', mode:'choices', revealChoice:true, options:[{id:0},{id:1}] });
  assert.equal(calls.length,0);
  view.adviceTurn = {key:'turn2',reference:null};
  await ask(202,null);
  assert.equal(calls.length,1);
  assert.deepEqual(sent.map(e => [e.kind,e.key,e.plan.kind,e.plan.id ?? e.plan.ids[0]]),[
    ['general','choose','general',8002], ['bid','bid1','choose',0], ['bid','bid2','choose',0],
    ['skill','reveal','choose',0], ['play','turn2','play',10300],
  ]);
  assert.equal(pilot.metrics().plays,1);
  assert.equal(pilot.metrics().total,5);
  assert.deepEqual(stops,[]);
  pilot.update(view,'end',{settled:true});
  assert.equal(pilot.metrics().taking,false);
});

test('an active skill is considered before requesting play, and a response uses only enabled local choices', async t => {
  mock(t);
  const {view,controls,start,tick,sent,calls,stops} = fixture(t);
  view.seats[0].generalId = 8009;
  view.skills = [{id:10,enabled:true,label:'技能'}];
  controls.preview = () => ({ key:'turn1',cards:[],choices:[],targets:[] });
  start(); await tick(0); await tick(351);
  assert.equal(sent[0].plan.kind,'active');
  assert.equal(sent[0].plan.skill,10);
  view.adviceTurn = null;
  view.decision = {kind:'skill-choice',key:'react',mode:'confirm',skill:23,options:[{id:1}],canCancel:true};
  view.history = [{type:'play',seat:1}];
  start(); await tick(0); await tick(851);
  assert.equal(sent[1].plan.id,1);
  assert.equal(calls.length,0);
  assert.deepEqual(stops,[]);
});

test('only a verified concealed Guhuo challenge can use a local pass', async t => {
  mock(t);
  const { view,pilot,start,tick,sent,calls } = fixture(t);
  view.seats[1].generalId = 8028;
  view.canPass = true;
  view.adviceTurn.reference = undefined;
  view.challenge = {seat:1,count:1,cards:[],guHuo:true};
  view.history = [{seat:1,type:'play',count:1,cards:[],hidden:true}];
  start(); await tick(0); await tick(851);
  assert.equal(sent[0].plan.kind,'pass');
  assert.equal(pilot.metrics().concealedPasses,1);
  assert.equal(calls.length,0);
});

test('stopping, native trustee, manual action and connection changes invalidate in-flight decisions', async t => {
  mock(t);
  for (const cause of ['dispose','scope','end','manual-operation','trustee','prompt-expired','account','connection','selection','changed','hand']) {
    let release;
    const f = fixture(t,{decide:input => new Promise(resolve => { release = () => resolve(single(input)); })});
    f.start(); await f.tick(0);
    if (cause === 'dispose') f.pilot.dispose();
    else if (cause === 'scope') f.scope.dispose();
    else if (cause === 'account') f.ctx.native.account = () => ({id:'2345'});
    else if (cause === 'connection') f.proxy.ConnId++;
    else if (cause === 'selection') f.view.selected.add(10300);
    else if (cause === 'changed') f.view.adviceTurn.key = 'other';
    else if (cause === 'hand') f.view.hand[0].id++;
    else f.pilot.update(f.view,cause,{seat:0,enabled:true});
    release(); await f.tick(0); await f.tick(2000);
    assert.equal(f.sent.length,0,cause);
    assert.equal(f.pilot.metrics().taking,false,cause);
    assert.ok(f.calls[0].signal.aborted,cause);
  }
});

test('an untrusted, stale or timed out suggestion cannot make the client issue a command', async t => {
  mock(t);
  for (const options of [
    {decide:() => new Promise(() => {})},
    {decide:() => ({move:{type:0,rank:0,score:0,cards:[]}})},
    {decide:() => ({move:{type:1,rank:5,score:5,cards:[{id:666,suit:1,rank:5}]}})},
    {decide:input => ({move:{...single(input).move,score:12}})},
    {decide:() => {throw Error('offline');}},
    {can:() => false},
    {remaining:1200},
  ]) {
    const f = fixture(t,options);
    f.start(); await f.tick(0); await f.tick(10000);
    assert.equal(f.sent.length,0);
    assert.equal(f.stops.length,1);
    assert.equal(f.pilot.metrics().taking,false);
  }
});

test('an incomplete hand, missing authorization or changed general menu returns control immediately', t => {
  mock(t);
  for (const [type, data] of [
    ['turn',{seat:0,optionKey:'turn1',actionable:true}],
    ['bid-turn',{seat:0,actionable:false}],
    ['general-options',{seat:0,optionKey:'choice2',actionable:true,replacement:true}],
  ]) {
    const f = fixture(t);
    f.view.completeHand = false;
    f.pilot.update(f.view,type,data);
    assert.equal(f.stops.length,1);
    assert.equal(f.sent.length,0);
    assert.equal(f.calls.length,0);
  }
});

test('on a failed native send or a negative acknowledgement the same action is never retried', async t => {
  mock(t);
  for (const ok of [true,false]) {
    const f = fixture(t,{send:() => ok});
    f.start(); await f.tick(0); await f.tick(860);
    f.pilot.update(f.view,'ack',{accepted:false});
    f.start(); await f.tick(5000);
    assert.equal(f.sent.length,1);
    assert.equal(f.stops.length,1);
  }
});

test('plans are rebuilt from the current hand, rejecting arbitrary options, re-used cards and illegal passes', () => {
  const input = {hand:deal(),canPass:false,previous:null};
  const {move} = single(input);
  assert.equal(checkedModelPlay(input,move).kind,'play');
  assert.equal(checkedModelPlay(input,{...move,swap:true}),null);
  assert.equal(checkedModelPlay(input,{...move,type:2,cards:[move.cards[0],move.cards[0]]}),null);
  assert.equal(checkedModelPlay(input,{...move,skill:5}),null);
  const pass = {type:0,score:0,rank:0,cards:[]};
  assert.equal(checkedModelPlay(input,pass),null);
  assert.equal(checkedModelPlay({...input,canPass:true,previous:move},pass).kind,'pass');
});
