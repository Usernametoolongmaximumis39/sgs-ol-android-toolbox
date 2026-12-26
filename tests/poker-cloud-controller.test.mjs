import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { installPokerCloud } from '../userscript/poker-cloud/controller.mjs';
import { createPokerFixture } from './poker-cloud-table-fixture.mjs';

const token = 'd'.repeat(64);
const waitFor = async (check, ms = 1500) => {
  const until = Date.now() + ms;
  while (!check() && Date.now() < until) await sleep(10);
  assert.ok(check(), 'condition timed out');
};

function setup(t, { decide, login, status = {}, supported = true } = {}) {
  const game = createPokerFixture();
  const { runtime, scene } = game;
  const calls = [], hints = [], frames = [];
  const answer = () => ({ move: { type: 1, cards: [frames.find(e => e.view)?.view.hand[0]] } });
  scene.SceneName = 'ModeScene';
  runtime.window = { conchConfig: { getOS: () => 'Conch-android' } };
  t.after(() => runtime.scope.dispose());
  const fetch = async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    const route = url.split('/').pop();
    const args = JSON.parse(options.body);
    calls.push({ route, args, signal: options.signal });
    let data;
    if (route === 'status') data = { self:'0012345678', channel:'official', access:'ok', quota:12, records:[], ...status };
    if (route === 'begin') data = { id:'game', seq:0, capture:1, window:12 };
    if (route === 'append') {
      assert.equal(args[1], frames.length + 1);
      frames.push(...[args[2]].flat());
      data = { seq: frames.length };
    }
    if (route === 'decide') data = decide ? await decide(answer) : answer();
    return { status:200, ok:true, json:async () => data };
  };
  const service = installPokerCloud(runtime, {
    fetch: supported ? fetch : null, login: login || (async () => token), render: hint => hints.push(hint),
  });
  const start = async () => {
    await service.action('connect');
    await service.action('arm');
    assert.equal(service.snapshot().phase, 'armed');
    scene.SceneName = 'PokerTableGameScene';
    game.opening();
    game.turn();
  };
  return { ...game, start, calls, frames, hints, service };
}

test('inference stays off without consent and on APKs without the dedicated bridge', async t => {
  for (const supported of [false, true]) {
    const { service, calls, opening, turn } = setup(t, { supported });
    if (!supported) await service.action('connect');
    await service.action('arm');
    opening();
    turn();
    assert.equal(service.snapshot().phase, supported ? 'off' : 'unsupported');
    assert.equal(calls.length, 0);
  }
});

test('pairing can be cancelled and a late credential cannot start a session', async t => {
  let complete;
  const { service, calls } = setup(t, { login: async (ctx, account, signal, valid, prompt) => {
    prompt({ status:'云端绑定 AB' });
    return new Promise(resolve => { complete = resolve; });
  } });
  const pairing = service.action('connect');
  assert.equal(service.snapshot().status, '云端绑定 AB');
  service.action('disconnect');
  complete(token);
  await pairing;
  assert.equal(service.snapshot().phase, 'off');
  assert.equal(calls.length, 0);
});

test('status rejects account mismatch, blocked quota, unverified results and incompatible versions', async t => {
  for (const status of [{ self:'0012345679' }, { access:'exhausted' }, { pending:{ id:1 } },
    { current:{ id:1 } }, { inferenceReady:false }, { updateRequired:true }, { access:'capacity' }]) {
    const { calls, service, scene, opening } = setup(t, { status });
    await service.action('connect');
    await service.action('arm');
    scene.SceneName = 'PokerTableGameScene';
    opening();
    assert.ok(['off','idle'].includes(service.snapshot().phase));
    assert.ok(calls.every(c => c.route === 'status'));
    service.action('disconnect');
  }
});

test('arming can be cancelled before matching and cannot take over an existing table', async t => {
  const { service, calls, scene, opening, turn } = setup(t);
  await service.action('connect');
  await service.action('arm');
  service.action('cancel');
  scene.SceneName = 'PokerTableGameScene';
  await service.action('arm');
  opening();
  turn();
  assert.equal(service.snapshot().phase, 'idle');
  assert.ok(calls.every(c => c.route === 'status'));
});

test('a quota change to one game on credit requires a separate acknowledgement', async t => {
  const status = {};
  const { service, calls } = setup(t, { status });
  await service.action('connect');
  Object.assign(status, { billing: 'one_game', quota: 0 });
  await service.action('arm');
  assert.equal(service.snapshot().phase, 'idle');
  assert.equal(service.snapshot().credit, true);
  assert.ok(calls.every(c => c.route === 'status'));
  await service.action('arm');
  assert.equal(service.snapshot().phase, 'armed');
});

test('temporary QQ login shows only the binding instruction and never stores a session in the panel', async t => {
  const { runtime, scene } = createPokerFixture();
  t.after(() => runtime.scope.dispose());
  scene.SceneName = 'ModeScene';
  runtime.window = { conchConfig: { getOS: () => 'Conch-android' } };
  const requests = [], challenge = 'a'.repeat(16), poll = 'b'.repeat(64);
  const fetch = async (url, options) => {
    const route = url.split('/').pop();
    requests.push([route, JSON.parse(options.body), options.headers.Authorization]);
    const data = route === 'login' ? { challenge, poll, suffix:'5678', alias:'XY' } :
      route === 'poll' ? { session:token } : { self:'0012345678', channel:'4399', access:'ok', quota:9, records:[] };
    return { ok:true, status:200, json:async () => data };
  };
  const service = installPokerCloud(runtime, { fetch });
  const snapshots = [];
  service.subscribe(s => snapshots.push(s));
  await service.action('connect');
  assert.equal(service.snapshot().phase, 'idle');
  assert.deepEqual(requests[0], ['login', [{toolbox:'0012345678'}], undefined]);
  assert.deepEqual(requests[1], ['poll', [challenge,poll], undefined]);
  assert.equal(requests[2][2], 'Bearer ' + token);
  const ui = JSON.stringify(snapshots);
  assert.match(ui, /云端绑定 XY/);
  for (const secret of [challenge,poll,token,'0012345678']) assert.ok(!ui.includes(secret));
});

test('one manual game sends a single public turn, shows a legal hint and submits one settlement', async t => {
  const { service, start, calls, frames, hints, turn, packet, opening, room } = setup(t);
  await start();
  turn();
  await waitFor(() => hints.at(-1)?.cards);
  const table = calls.find(c => c.route === 'begin').args[0];
  assert.equal(table.live, true);
  assert.equal(table.self, 0);
  assert.deepEqual(table.members, ['12345678','12345679','12345680']);
  assert.equal(frames.filter(e => e.view).length, 1);
  assert.equal(frames.at(-1).view.hand.length, 20);
  assert.equal(calls.filter(c => c.route === 'decide').length, 1);
  assert.equal(hints.at(-1).title, '单张');
  const ui = JSON.stringify(service.snapshot());
  assert.ok(!ui.includes(token) && !ui.includes('12345678') && !ui.includes('hand'));
  const end = { gamemodel:47, table_id:room.TableId, game_id:'18446744073709551614',
    game_results:[{ seat_id:0, result:1, param1:200, nickname:'private' }] };
  packet(108023,end);
  packet(108023,end);
  assert.equal(hints.at(-1), null);
  await waitFor(() => frames.at(-1).kind === 'end');
  assert.equal(frames.at(-1).game, end.game_id);
  assert.equal(frames.at(-1).award, 200);
  assert.ok(!JSON.stringify(frames).includes('private'));
  await waitFor(() => service.snapshot().phase === 'idle', 4000);
  opening(); turn();
  assert.equal(frames.filter(f => f.kind === 'end').length, 1);
  assert.equal(calls.filter(c => c.route === 'begin').length, 1);
});

test('trustee, account change, disconnect and disposal suppress even a successful late response', async t => {
  for (const event of ['trustee','account','disconnect','dispose']) {
    let finish;
    const { start, calls, hints, service, runtime, packet } = setup(t, {
      decide: answer => new Promise(resolve => { finish = () => resolve(answer()); }),
    });
    await start();
    await waitFor(() => finish);
    if (event === 'trustee') packet(201026, {state_list:[{seat:0,is_trust:1}]});
    if (event === 'account') runtime.game.CurrentPlayer.ClientId++;
    if (event === 'disconnect') service.action('disconnect');
    if (event === 'dispose') runtime.scope.dispose();
    finish();
    await waitFor(() => hints.at(-1) === null);
    assert.ok(!hints.some(h => h?.cards));
    if (event !== 'account') assert.ok(calls.find(c => c.route === 'decide').signal.aborted);
    runtime.scope.dispose();
  }
});

test('a suggestion referencing a card outside the hand is never displayed', async t => {
  const { start, hints } = setup(t, { decide: () => ({ move:{ type:1, cards:[{ id:99999 }] } }) });
  await start();
  await waitFor(() => hints.at(-1)?.title === '暂无建议');
  assert.ok(!hints.some(h => h?.cards));
});
