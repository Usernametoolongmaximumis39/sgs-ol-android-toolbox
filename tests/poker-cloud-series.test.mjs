import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { pokerLobbyFixture } from './poker-cloud-lobby-fixture.mjs';
import { createPokerFixture } from './poker-cloud-table-fixture.mjs';
import { PROTOCOL } from '../shared/plugins/poker-lobby/live/transport.js';
import { installPokerCloud } from '../userscript/poker-cloud/controller.mjs';

const plan = { limit:3, scheme:'B' };
const ticket = '3'.repeat(36);
const single = card => ({ move:{type:1,rank:card.rank,score:card.rank,cards:[card]} });
async function fixture(t, options={}) {
  const f = pokerLobbyFixture();
  const calls = [], hints = [], sent = [], frames = [];
  let id = 0, start = 0;
  f.proxy.M = (type,body) => {sent.push({type,body}); return true;};
  const fetch = async (url, {body,signal}) => {
    const name = url.split('/').pop();
    const args = JSON.parse(body);
    calls.push([name,...args]);
    let data;
    if (name === 'status') data = {self:'0012345678',channel:'official',quota:20,access:'ok',records:[], ...options.status};
    if (name === 'wait') data = args[0] === true ? { position:options.position || 0, reservation:ticket } :
      {position:0, remainingMs:options.expired ? 500 : 300000};
    if (name === 'begin') {
      start=frames.length;
      data = {id:'round'+(++id),seq:0,capture:1,window:12};
    }
    if (name === 'append') {
      frames.push(...[args[2]].flat());
      const unconfirmed = options.badEnd && frames.at(-1).kind === 'end';
      data={seq:frames.length-start-(unconfirmed ? 1 : 0)};
    }
    if (name === 'decide') {
      const card = frames.at(-1).view.hand[0];
      data = options.decide ? await options.decide(card,signal) : single(card);
    }
    return {status:200,ok:true,json:async()=>data};
  };
  const service = installPokerCloud(f.runtime,{fetch,login:async()=> 'a'.repeat(64),render:h=>hints.push(h)});
  t.after(()=>f.runtime.scope.dispose());
  await service.action('connect');
  const wait = async (check,ms=4300) => {
    const until = Date.now()+ms;
    while(!check() && Date.now()<until) await sleep(10);
    assert.ok(check(),JSON.stringify({state:service.snapshot(),native:f.native,sent:sent.map(p=>p.type)}));
  };
  const settle = (game, result=0, beans=200) => {
    f.packet(PROTOCOL.over);
    f.result();
    const data = {gamemodel:47,table_id:f.room.TableId,game_id:game,game_results:[{seat_id:0,result,param1:beans}]};
    f.packet(108023,data);
    f.packet(108023,data);
  };
  const enter = () => { f.queue(); f.sit(); f.opening(); f.turn(); };
  return {...f, wait, settle, enter, service, calls, frames, hints, sent};
}

test('a series requires the selected plan, current lobby, available beans and positive cloud admission', async t => {
  for (const [arg, config] of [[{limit:-1,scheme:'B'},{}],[{limit:3,scheme:'X'},{}],[plan,{expired:true}],
    [plan,{status:{quota:0,billing:'one_game'}}],[plan,{status:{current:{id:'x'}}}],[plan,{status:{inferenceReady:false}}],
    [plan,{status:{pending:{}}}],[plan,{status:{access:'paused'}}],[plan,{empty:true}]]) {
    const {service,native,goods,calls} = await fixture(t, config);
    if (config.empty) goods.owned = 0;
    await service.action('series',arg);
    assert.equal(service.snapshot().phase,'idle');
    assert.deepEqual(native,[]);
    if (config.expired) assert.deepEqual(calls.at(-1),['wait',{release:ticket}]);
    service.action('disconnect');
  }
});

test('stop while waiting releases only our reservation without native matching', async t => {
  const {service,calls,wait,native} = await fixture(t,{position:2});
  const pending = service.action('series',plan);
  await wait(()=>service.snapshot().status.includes('第 2 位'));
  service.action('stopSeries');
  await pending;
  assert.equal(service.snapshot().phase,'idle');
  assert.deepEqual(calls.at(-1),['wait',{release:ticket}]);
  assert.deepEqual(native,[]);
});

test('stop during confirmed matching invokes native cancel once and cannot take a late seat', async t => {
  const f=await fixture(t);
  await f.service.action('series',plan);
  f.queue();
  f.service.action('stopSeries');
  f.service.action('stopSeries');
  f.event(20546,{model:175,opType:2,result:1000});
  await f.wait(()=>f.service.snapshot().phase==='idle');
  f.sit(); f.opening(); f.turn();
  assert.deepEqual(f.native,[[1,175,0,2],[2,175]]);
  assert.ok(!f.calls.some(c=>c[0]==='begin'));
  assert.deepEqual(f.sent,[]);
});

test('manual takeover cancels pending inference and suppresses further automatic matching',async t=>{
  let reply, signal;
  const f=await fixture(t,{decide:(card,s)=>new Promise(resolve=>{reply=()=>resolve(single(card));signal=s;})});
  await f.service.action('series',plan);
  f.enter();
  await f.wait(()=>reply);
  f.hints.at(-1).takeover();
  assert.ok(signal.aborted);
  reply();
  f.settle('18446744073709551614');
  await f.wait(()=>f.service.snapshot().phase==='idle');
  assert.deepEqual(f.sent,[]);
  assert.deepEqual(f.native,[[1,175,0,2]]);
  assert.ok(f.frames.some(e=>e.kind==='end'));
});

test('an unconfirmed cloud end or a changed connection never starts the next game',async t=>{
  for (const connectionChanged of [false,true]) {
    const f=await fixture(t,{badEnd:true});
    await f.service.action('series',{scheme:'B',limit:0});
    f.enter();
    if (connectionChanged) f.proxy.ConnId++;
    else f.settle('18446744073709551614');
    await f.wait(()=>f.service.snapshot().phase==='idle');
    assert.equal(f.service.snapshot().series.games,0);
    assert.equal(f.service.snapshot().automatic,false);
    assert.deepEqual(f.native,[[1,175,0,2]]);
    assert.deepEqual(f.sent,[]);
    f.service.action('disconnect');
  }
});

test('manual action in a reserved game revokes automation without repeating the action',async t=>{
  const f=await fixture(t);
  await f.service.action('series',plan);
  f.enter();
  f.proxy.M(201002,{putCards:[]});
  await f.wait(()=>f.service.snapshot().automatic===false);
  assert.deepEqual(f.sent.map(p=>p.type),[201002]);
  assert.ok(!f.calls.some(c=>c[0]==='decide'));
  assert.deepEqual(f.native,[[1,175,0,2]]);
});

test('full series requests a fresh reservation after acknowledged end and return, then obeys stop after this round',async t=>{
  const f=await fixture(t);
  const {service,native,sent,calls,wait}=f;
  await service.action('series',plan);
  await service.action('series',plan);
  assert.equal(service.snapshot().phase,'matching');
  assert.deepEqual(calls.filter(c=>c[0]==='wait'),[['wait',true],['wait',{match:ticket}]]);
  f.enter();
  await wait(()=>sent.length===1);
  assert.equal(sent[0].type,201002);
  f.packet(201003,{result_id:0});
  f.settle('18446744073709551614');
  await wait(()=>native.some(([type])=>type==='close'));
  assert.equal(service.snapshot().phase,'returning');
  assert.equal(native.length,2);
  assert.equal(f.frames.at(-1).stats.opened,2000);
  assert.equal(f.frames.at(-1).stats.plays,1);
  f.returned();
  await wait(()=>service.snapshot().phase==='matching');
  assert.equal(calls.filter(c=>c[0]==='wait' && c[1]===true).length,2);
  assert.deepEqual(native,[[1,175,0,2],['close'],[1,175,0,2]]);
  f.enter();
  await wait(()=>sent.length===2);
  service.action('afterThis');
  assert.equal(service.snapshot().stopAfter,true);
  f.packet(201003,{result_id:0});
  f.settle('18446744073709551613',1,-100);
  await wait(()=>service.snapshot().phase==='idle');
  assert.deepEqual(service.snapshot().series,{games:2,wins:1,beans:100,limit:3,scheme:'B'});
  assert.equal(calls.filter(c=>c[0]==='begin' && c[1].scheme==='B').length,2);
  assert.equal(f.frames.filter(e=>e.kind==='end').length,2);
  assert.equal(native.length,3);
});

test('a one-game plan selects, bids, plays and stops without using the replay button',async t=>{
  const f=await fixture(t);
  const source=createPokerFixture();
  const packets=[];
  for (const id of Object.values(PROTOCOL)) source.proxy.on(id,source.runtime.scope,p=>packets.push([id,p.Protocol.Data.ProtoObj]));
  source.opening();source.turn();source.runtime.scope.dispose();
  await f.service.action('series',{limit:1,scheme:'A'});
  f.queue();f.sit();
  for(const [id,body] of packets){
    f.packet(id,body);
    const next = id===201006 ? [201010,201011] : id===201014 && body.opt_seat===0 ? [201015,201016] :
      id===201001 ? [201002,201003] : null;
    if (!next) continue;
    await f.wait(()=>f.sent.some(p=>p.type===next[0]));
    f.packet(next[1],{result_id:0});
  }
  f.settle('18446744073709551614');
  await f.wait(()=>f.service.snapshot().phase==='idle');
  assert.deepEqual(f.sent.map(p=>p.type),[201007,201010,201015,201002]);
  assert.deepEqual(f.native,[[1,175,0,2]]);
  assert.deepEqual(f.service.snapshot().series,{games:1,wins:1,beans:200,limit:1,scheme:'A'});
});
