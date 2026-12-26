import test from 'node:test';
import assert from 'node:assert/strict';
import { createLedgerStore } from '../android/src/ledger-store.mjs';
import { createCloudLink } from '../android/src/cloud-link.mjs';
import { mountOverlayHost } from '../android/src/overlay-host.mjs';
import { createGameAdapter } from '../shared/core/game.js';
import { ResourceScope } from '../shared/core/resources.js';
import { initialState, reduce, reduceLive } from '../shared/plugins/cards/model.js';
import { createController } from '../shared/plugins/ledger/controller.js';

test('live card reduction matches immutable journal, including source invalidation and reconnect', () => {
  let live = initialState(), journal = initialState(), seq = 0;
  function send(type, payload, sessionId = 1) {
    const event = { type, payload, sessionId, seq: ++seq };
    const before = JSON.stringify(journal);
    journal = reduce(journal, event);
    const cards = live.cards;
    live = reduceLive(live, event);
    if (type === 'PubGsCMoveCard') assert.equal(live.cards, cards);
    assert.deepEqual(live, journal);
    return before;
  }
  send('MsgGamePlayCardNtf', { CardList: Array.from({ length: 160 }, (_, i) => i + 1) });
  const old = journal;
  const before = send('toolbox:snapshot', { selfSeatId: 0, seats: [{ seatId: 1, name: 'A' }] });
  assert.equal(JSON.stringify(old), before);
  for (let i = 1; i <= 12; i++) send('PubGsCMoveCard', { FromZone: 1, FromID: 255, ToZone: 5, ToID: 1,
    CardCount: 1, CardIDs: [i], MoveType: 1 });
  send('PubGsCMoveCard', { FromZone: 5, FromID: 1, ToZone: 5, ToID: 0, CardCount: 1, CardIDs: [1], MoveType: 27 });
  assert.ok(live.origins?.[1]);
  send('toolbox:snapshot', { seats: [{ seatId: 1, name: 'B' }] });
  assert.equal(live.origins?.[1], undefined);
  send('MsgReconnectGame', {});
  send('MsgGamePlayCardNtf', { CardList: [2, 3] }, 2);
});

test('visible scene avoids dispatcher discovery and tracks transitions without a stale cache', () => {
  let probes = 0;
  const first = { SceneName: 'HallScene' }, second = { SceneName: 'GameScene' };
  const layer = { name: 'SceneLayer', _children: [first] };
  const stage = { _children: [layer], get ged() { probes++; return null; } };
  const game = createGameAdapter({ Laya: { stage } }, null, null, { watchScene: false });
  assert.equal(game.getScene(), first);
  layer._children.push(second);
  assert.equal(game.getScene(), second);
  second.visible = false;
  assert.equal(game.getScene(), first);
  assert.equal(probes, 0);
  stage._events = { SWITCH_SCENE: { caller: { CurrentScene: first } } };
  layer._children = [];
  assert.equal(game.getScene(), first);
  assert.ok(probes > 0);
});

test('collapsed UI sends compact stats, refreshes details on invalidation and supports old WebViews', () => {
  let tick, invalidate, reads = 0, hydration = 0, preview = true;
  const win = { console, clearTimeout, setInterval(fn) { tick = fn; return 1; }, clearInterval() { tick = null; } };
  const states = [], who = { id: '1' }, history = { who, matches: [{ result: 0 }, { result: 1 }], records: [], names: {} };
  const services = {
    ledger: { preview: () => ({ who, items: [] }), summary: () => ({ who, items: [] }),
      subscribe(fn) { invalidate = fn; return () => { invalidate = null; }; },
      view() { return { records: [++hydration] }; } },
    matches: { view: () => history }, rewards: { snapshot() { reads++; return { config: {} }; } },
  };
  const host = mountOverlayHost(win, { snapshot: () => ({ orbPreview: preview }), listen: () => () => {} }, services,
    { enabled: () => false, status: () => '' }, { source: () => '', dispose() {} },
    (method, raw) => { if (method === 'deliverToolboxUi') states.push(JSON.parse(raw)); });
  const send = packet => win.__sgsol4399UiRequest(JSON.stringify(packet));
  send({ type: 'ready', key: 'preview-v1' });
  tick(); tick();
  assert.equal(states.length, 1);
  assert.equal(reads, 0);
  assert.equal(states[0].matches.summary.rate, 0.5);
  assert.deepEqual(states[0].matches.matches, []);
  send({ type: 'view', mode: 'panel', category: 'records' });
  tick(); tick();
  assert.equal(hydration, 1);
  assert.deepEqual(states.at(-1).matches.matches, history.matches);
  invalidate(); tick();
  assert.deepEqual(states.at(-1).ledgerDetails.records, [2]);
  preview = false;
  send({ type: 'view', mode: 'collapsed' });
  assert.equal(invalidate, null);
  assert.equal(states.at(-1).ledgerDetails, undefined);
  assert.equal(states.at(-1).matches, undefined);
  send({ type: 'ready' });
  assert.deepEqual(states.at(-1).matches.matches, history.matches);
  send({ type: 'disconnected' });
  assert.equal(tick, null);
  const count = states.length;
  host.open();
  assert.equal(states.length, count);
  send({ type: 'ready', key: 'preview-v1' });
  assert.equal(states[count].type, 'open');
  assert.equal(states[count + 1].type, 'state');
  host.dispose();
  assert.equal(tick, null);
});

test('large cloud messages yield, remain ordered, and cancel on reset', async () => {
  const chunks = [];
  const a = createCloudLink(globalThis, packet => { chunks.push(packet); b.receive(packet); }, {});
  const b = createCloudLink(globalThis, packet => a.receive(packet), { echo: ([text]) => text });
  const text = 'a😃'.repeat(42000);
  try {
    const first = a.request('echo', [text]), second = a.request('echo', [text + '!']);
    await Promise.resolve();
    assert.ok(chunks.length > 0 && chunks.length <= 4);
    assert.deepEqual(await Promise.all([first, second]), [text, text + '!']);
    const pending = a.request('echo', [text]);
    await Promise.resolve();
    a.reset();
    await assert.rejects(pending, /重载/);
  } finally { a.reset(); b.reset(); }
});

test('ledger pages yield between bridge calls and stop on account change; legacy bridge still works', async () => {
  const calls = [];
  const store = createLedgerStore(globalThis, (method, account, cursor) => {
    if (method === 'supportsLedgerPages') return true;
    assert.equal(method, 'ledgerPage');
    assert.equal(account, '1');
    calls.push(cursor);
    return JSON.stringify([{ id: cursor }, cursor === '0' ? '123' : '']);
  });
  const first = store.list('1');
  assert.deepEqual(calls, ['0']);
  assert.deepEqual(await first, [{ id: '0' }, { id: '123' }]);
  let current = true;
  const stale = store.list('1', () => current);
  current = false;
  assert.deepEqual(await stale, []);
  assert.deepEqual(calls, ['0', '123', '0']);
  const legacy = createLedgerStore(globalThis, name => {
    if (name === 'ledgerList') return '[{"id":"old"}]';
    throw new Error('unsupported');
  });
  assert.deepEqual(await legacy.list('1'), [{ id: 'old' }]);
});

test('ledger compact summary samples inventory once and skips unchanged writes and icons', t => {
  const scope = new ResourceScope();
  t.after(() => scope.dispose());
  let writes = 0, lookups = 0, icons = 0, amount = 12;
  const goods = { selfBagFinished: true, goodsList: [], GetGoodsNumByBaseID: () => 1, GetGoodsByBaseID() { icons++; } };
  const ledger = createController({ window: {}, scope,
    native: { account: () => ({ id: '1' }), observe() {}, manager() { lookups++; return goods; } },
    game: { getConfigData: () => null, getSelf: () => ({ YuanBao: amount, BindYuanBao: 0, FreeLimitYuanBaoNum: 0 }) },
    settings: { get: (_, fallback) => fallback, set() { writes++; } },
  }, { store: { list: async () => [] } });
  const initial = writes;
  lookups = 0;
  ledger.summary({ compact: true });
  assert.equal(lookups, 1);
  assert.equal(icons, 0);
  assert.equal(writes, initial);
  amount++;
  assert.equal(ledger.preview().items[0].count, amount);
  ledger.summary({ compact: true });
  assert.equal(writes, initial + 1);
});

test('mixed cloud requests execute in send order and a reset bypasses the old yield', async () => {
  let resume;
  const clock = { clearTimeout, setTimeout: (fn, ms) => ms ? setTimeout(fn, ms) : (resume = fn) };
  const seen = [], packets = [];
  const a = createCloudLink(clock, packet => { packets.push(packet); b.receive(packet); }, {});
  const b = createCloudLink(globalThis, packet => a.receive(packet), { save: ([id]) => seen.push(id) });
  try {
    const big = 'x'.repeat(60000);
    const first = a.request('save', [1, big]), second = a.request('save', [2]);
    await Promise.resolve();
    assert.deepEqual(seen, []);
    resume();
    await Promise.all([first, second]);
    assert.deepEqual(seen, [1, 2]);
    const stale = a.request('save', [3, big]);
    await new Promise(resolve => setImmediate(resolve));
    a.reset();
    assert.equal(packets.at(-1).message.kind, 'discard');
    await assert.rejects(stale, /重载/);
    const fresh = a.request('save', [4]);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(seen, [1, 2, 4]);
    resume();
    await fresh;
  } finally { a.reset(); b.reset(); }
});

test('hidden layers and detached routers are not returned as current scenes', () => {
  const layer = { name: 'SceneLayer', visible: false, _children: [{ SceneName: 'HallScene' }] };
  const router = name => ({ ged: { _events: { SWITCH_SCENE: { caller: { CurrentScene: { SceneName: name } } } } } });
  const stage = { _children: [layer, router('A')] };
  const game = createGameAdapter({ Laya: { stage } }, null, null, { watchScene: false });
  assert.equal(game.getScene().SceneName, 'A');
  assert.equal(game.getScene().SceneName, 'A');
  stage._children[1] = router('B');
  assert.equal(game.getScene().SceneName, 'B');
  stage._children[1].ged._events.SWITCH_SCENE.caller.CurrentScene = layer._children[0];
  assert.equal(game.getScene(), null);
  stage._children.pop();
  assert.equal(game.getScene(), null);
});

test('failed live events do not advance the journal or mutate existing cards', () => {
  const state = reduceLive(initialState(), { type: 'MsgGamePlayCardNtf', payload: { CardList: [1, 2] } });
  const before = structuredClone(state);
  assert.throws(() => reduceLive(state, { type: 'PubGsCMoveCard', payload: {
    FromZone: 1, ToZone: 5, CardCount: 1, MoveType: 1, SpellID: Symbol('invalid'),
  } }));
  assert.deepEqual(state, before);
});

test('storage quota, delayed names and rejected writes stay isolated to their account', async t => {
  const scope = new ResourceScope();
  t.after(() => scope.dispose());
  let id = '1', rejectWrite, consume, name, tick, config, writes = 0;
  scope.interval = fn => { tick = fn; };
  const goods = { selfBagFinished: true, goodsList: [], GetGoodsNumByBaseID: () => 1 };
  const ledger = createController({ window: {}, scope,
    native: { account: () => ({ id }), observe(_, fn) { consume = fn; }, manager: () => goods },
    game: { getConfigData: key => key === 'ff_tiangong' ? config : null,
      getSelf: () => ({ YuanBao: 5, BindYuanBao: 0, FreeLimitYuanBaoNum: 0 }) },
    settings: { get: (_, fallback) => fallback, set() { writes++; if (id === '1') throw Error('quota'); } },
  }, { refreshCachedConfig: true, getItemName: () => name, store: {
    list: async () => [{ id: 'a', kind: 'goods', items: [{ id: 123, name: '物品 123', delta: 1 }] }],
    put: () => new Promise((_, reject) => { rejectWrite = reject; }),
  } });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(ledger.summary().error, /存储/);
  assert.equal(writes, 1);
  ledger.view();
  name = '新道具';
  assert.equal(ledger.detailsChanged(), true);
  assert.equal(ledger.view().records[0].items[0].name, name);
  tick();
  let changes = 0;
  ledger.subscribe(() => changes++);
  config = { root: { Common: [] } };
  tick();
  assert.ok(changes);
  consume('ClientLoginRep', { id }, { id });
  id = '2';
  ledger.summary();
  rejectWrite(Error('old account'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ledger.summary().error, '');
});
