import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, zlibSync } from 'fflate';
import { ResourceScope } from '../shared/core/resources.js';
import { expand, unwrap } from '../shared/shared/replay-file.js';
import { recordingId, settlementId } from '../shared/plugins/poker-lobby/recording-id.js';
import { replayRequest, replayWait } from '../shared/plugins/poker-lobby/live/replay-clock.js';
import { fetchFile } from '../shared/plugins/poker-lobby/live/native-replay.js';
import { createDelivery } from '../userscript/poker-cloud/delivery.mjs';

const game = '18446744073709551615';
const url = 'https://olgamevideofile.sanguosha.com/a123/sgs_replay_' + game + '_1700000000.sip';
const token = 'a'.repeat(64);
const channel = 'official', self = '0000010001';
const key = 'sgs:cloud:end:' + channel + ':' + self;
const id = 'ticket_1';

// A synthetic three-seat server replay, including a 64-bit protobuf game ID.
function replay({ account = 10001, number = game, section = 2, packed = false } = {}) {
  const concat = (...parts) => Buffer.concat(parts.map(p => Buffer.from(p)));
  const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const varint = value => {
    let n = BigInt(value);
    const out = [];
    while (n >= 128n) { out.push(Number(n & 127n) | 128); n >>= 7n; }
    return [...out, Number(n)];
  };
  const text = b => concat(varint(b.length), b);
  const field = (n, v) => concat(varint(n * 8), varint(v));
  const seat = (s, uid) => concat(varint(50 * 8 + 2), text(concat(field(1,s), field(2,uid))));
  const header = concat(field(3,47),field(4,175),field(5,section),seat(0,account),seat(1,10002),seat(2,10003));
  function frame(kind, data) {
    const body = packed ? zlibSync(data) : data;
    return concat(...[1,1,0,kind,0,3310,1].map(u32), [Number(packed),0],u32(body.length),body);
  }
  const bytes = concat(text('3.3.10'), text('SanGuoShaServer'), Buffer.alloc(12), Buffer.alloc(4),
    Buffer.alloc(8),u32(175),u32(section),u32(0),[0],u32(header.length),header,
    frame(201005,field(1,1)),frame(108023,concat(field(1,47),field(14,number),field(15,175),field(16,section))));
  return packed ? zipSync({'synthetic.sgs': bytes}) : new Uint8Array(bytes);
}

function fixture(t, options = {}) {
  const storage = new Map(), calls = [], messages = [], progress = [], quotas = [];
  const account = {id: 10001}, scope = new ResourceScope();
  const body = options.body || replay();
  const state = { self, channel, quota: 47, records: [{ id, game, number: 2, state: 'missing' }], ...options.state };
  const proxy = { ConnId: 1, IsOffline: false, _events: { close: { caller: {
    RequestRecord(requested, owner, finish) {
      calls.push(['lookup', requested]);
      if (options.lookup) return options.lookup(win, finish, requested);
      finish({ code:0, data:{record_url:options.url || url} }, requested);
    }
  } } } };
  if (options.remake) {
    const manager = { GetSevenDayRecordFromPhp(requested) {
      calls.push(['lookup',requested]);
      this.getRecordPathResult((options.owner || 'fixture') + '_' + requested, { code:0, data:{ record_url:url } });
    } };
    const login = { LoginUserName:'fixture', constructor:{ managerList:[manager] } };
    proxy._events = {};
    options.login = login;
  }
  const win = {
    conchConfig: {getOS: () => 'Conch-android'},
    localStorage: {
      getItem: name => storage.get(name) ?? null,
      setItem: (name, value) => storage.set(name, value),
      removeItem: name => storage.delete(name),
    },
    async fetch(address, init) {
      if (init.method === 'GET') {
        calls.push(['get',address,init]);
        options.downloading?.(account,proxy);
        const status = options.status || 200;
        return { status, ok:status === 200, headers:{
          get: name => name === 'retry-after' ? '9000' : String(body.length),
        }, arrayBuffer:async () => body.slice().buffer };
      }
      const route = address.split('/').pop();
      calls.push([route,init.body,init.headers]);
      const data = route === 'status' ? state : route === 'upload' ? 'received' : options.post?.(route,init);
      return {status:200,ok:true,json:async () => data};
    },
  };
  const ctx = { window:win, scope, game:{getServerProxy:() => proxy}, native:{
    account:() => account, manager: name => name === 'LoginManager' ? options.login || {LoginUserName:'fixture'} : null,
  } };
  const queue = createDelivery(ctx,token,account.id,channel,() => true,
    m => messages.push(m),m => progress.push(m),n => quotas.push(n));
  t.after(() => scope.dispose());
  return { win, scope, ctx, proxy, queue, calls, storage, account, messages, progress, quotas, state };
}

test('remake uses its native seven-day replay callback for the current login only', async t => {
  for (const owner of ['fixture','other']) {
    const f = fixture(t,{remake:true,owner});
    await f.queue.sync();
    assert.deepEqual(f.calls.filter(row => row[0] === 'lookup'), [['lookup', game]]);
    for (const name of ['get','link','upload'])
      assert.equal(f.calls.some(row => row[0] === name),owner === 'fixture',name);
    assert.ok(!f.calls.some(row => String(row[1]).includes(owner + '_')));
    f.scope.dispose();
  }
});

test('current remake uses RequestRecord on its native receiver even when the seven-day UI method exists', async t => {
  const f = fixture(t);
  const manager = {
    RequestRecord(requested, owner, finish) {
      assert.equal(this, manager);
      f.calls.push(['lookup', requested]);
      queueMicrotask(() => finish.call(owner, { code: '0', data: { record_url: url } }, requested));
    },
    GetSevenDayRecordFromPhp() { assert.fail('the UI wrapper requires its native receiver'); },
  };
  f.proxy._events.close.caller = manager;
  await f.queue.sync();
  assert.deepEqual(f.calls.map(c => c[0]), ['status', 'lookup', 'get', 'link', 'upload']);
  assert.equal(f.calls[1][1], game);
});

test('battle history uses the same ticket and replay clock through the scoped file transport', async t => {
  const f = fixture(t);
  f.win.fetch = () => assert.fail('history should use the configured download transport');
  f.ctx.fetchReplayFile = async (address, options) => {
    assert.equal(address, url);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    f.calls.push(['history get']);
    return new Response(Uint8Array.of(23));
  };
  const download = () => fetchFile(f.ctx, game, f.scope.signal, () => true);
  assert.deepEqual(await download(), Uint8Array.of(23));
  assert.equal(await download(), undefined);
  assert.deepEqual(f.calls, [['lookup', game], ['history get']]);
});

test('Conch downloads and validates the signed-in seat, then links and uploads original bytes', async t => {
  const body = replay({ packed:true });
  const f = fixture(t,{body});
  const original = globalThis.DecompressionStream;
  try {
    globalThis.DecompressionStream = undefined;
    await f.queue.sync();
  } finally { globalThis.DecompressionStream = original; }
  assert.deepEqual(f.calls.map(c => c[0]), ['status','lookup','get','link','upload']);
  assert.equal(f.calls[1][1], game);
  assert.equal(f.calls[2][1],url);
  assert.equal(f.calls[2][2].credentials,'omit');
  assert.equal(f.calls[2][2].redirect,'error');
  assert.equal(f.calls[2][2].headers,undefined);
  assert.deepEqual(JSON.parse(f.calls[3][1]),[id,url]);
  assert.deepEqual(f.calls[4][1],body);
  assert.equal(f.calls[4][2]['X-Ticket'],id);
  assert.deepEqual(f.quotas,[47]);
  assert.match(f.messages[0],/录像已收/);
  for (const value of f.storage.values()) {
    assert.ok(!value.includes(token) && !value.includes('fixture') && !value.includes('https://'));
  }
});

test('wrong seat, mode section, game number, file format or expired connection never reach link/upload', async t => {
  for (const options of [
    {body:replay({account:55})}, {body:replay({section:3})}, {body:replay({number:12})},
    {body:new Uint8Array([1,2,3])}, {downloading:account => account.id++},
    {downloading:(_,proxy) => proxy.ConnId++},
  ]) {
    const f = fixture(t,options);
    await f.queue.sync();
    assert.deepEqual(f.calls.map(c => c[0]),['status','lookup','get']);
    f.queue.close();
  }
});

test('only exact official .sip URLs for the outstanding game are fetched', async t => {
  for (const address of [url+'?x=1',url.replace(game,'2'),url.replace('.com/', '.com.example/'),url.replace('https:', 'http:')]) {
    const f = fixture(t,{url:address});
    await f.queue.sync();
    assert.deepEqual(f.calls.map(c => c[0]),['status','lookup']);
    f.queue.close();
  }
});

test('account mismatch, channel mismatch, disabled session and acknowledged records make no lookup', async t => {
  for (const state of [{self:'0000010002'}, {channel:'4399'}, {records:[{id, game, state:'review'}]}]) {
    const f = fixture(t,{state});
    await f.queue.sync();
    assert.deepEqual(f.calls.map(c => c[0]),['status']);
    f.queue.close();
  }
  const f = fixture(t);
  f.account.id++;
  await f.queue.sync();
  f.account.id--;
  f.scope.dispose();
  await f.queue.sync();
  assert.equal(f.calls.length,0);
});

test('the exact local replay is delivered during a persistent official HTTP 405 cooldown', async t => {
  const f = fixture(t,{status:405});
  await f.queue.sync();
  assert.ok(replayWait(f.win) > 8999000);
  await f.queue.sync();
  assert.deepEqual(f.calls.map(c => c[0]),['status','lookup','get','status']);
  const reads = [];
  f.win.indexedDB = { open(name) {
    const open = {};
    queueMicrotask(() => {
      if (name !== 'localVideo') return open.onerror();
      open.result = { close() {}, transaction(store, mode) {
        const tx = { objectStore: table => ({ get(k) {
          reads.push([store,mode,table,k]);
          const req = {result:{data:replay()}};
          queueMicrotask(() => { req.onsuccess(); tx.oncomplete(); });
          return req;
        } }) };
        return tx;
      } };
      open.onsuccess();
    });
    return open;
  } };
  await f.queue.sync();
  assert.deepEqual(reads,[['videoData','readonly','videoData','fixture_'+game]]);
  assert.deepEqual(f.calls.map(c => c[0]),['status','lookup','get','status','status','upload']);
});

test('resumes only the exact pending settlement sequence and retains it until acknowledged', async t => {
  const f = fixture(t,{state:{records:[],current:{id,seq:4}},post:() => ({seq:5})});
  const end = {kind:'end',game,reason:'interrupted',result:0,award:1};
  f.queue.save(id,game,0,1,null,{seq:5,end});
  f.queue.failed();
  const pending = f.storage.get(key);
  assert.deepEqual(JSON.parse(pending),{id,seq:5,end});
  f.state.current.seq = 2;
  await f.queue.sync();
  assert.equal(f.storage.get(key),pending);
  f.state.current.seq = 4;
  await f.queue.sync();
  assert.deepEqual(f.calls.map(c => c[0]),['status','status','append','status']);
  assert.deepEqual(JSON.parse(f.calls[2][1]),[id,5,end]);
  assert.equal(f.storage.has(key),false);
});

test('lookup reserves an extra interval on failure, serializes Conch requests and fails closed without persistence', async t => {
  const {win} = fixture(t);
  const active = () => true;
  const attempt = task => replayRequest(win,undefined,true,active,task);
  const running = attempt(async () => ({status:500}));
  assert.equal(await attempt(() => assert.fail('concurrent lookup')),null);
  await running;
  assert.ok(replayWait(win) > 13000);
  assert.equal(await attempt(() => assert.fail('early lookup')),null);
  const blank = fixture(t).win;
  blank.localStorage.setItem = () => {};
  assert.equal(await replayRequest(blank,undefined,true,active,() => assert.fail('unreserved lookup')),null);
  delete blank.conchConfig;
  assert.equal(await replayRequest(blank,undefined,true,active,() => assert.fail('unlocked browser')),null);
});

test('64-bit recording IDs survive native Long objects and reject rounded numbers', () => {
  assert.equal(recordingId({high:-1,low:-1}),game);
  assert.equal(settlementId({protocol:{Data:{ProtoObj:{gameId:game}}}}),game);
  for (const value of ['01',-1,0,Number(game),'18446744073709551616']) assert.equal(recordingId(value),null);
});

test('native metadata 405 is observed even without HTTP event listeners and the game method is restored', async t => {
  class HttpRequest {
    send() { this.http = {status:405,getResponseHeader:() => '10800'}; }
  }
  const original = HttpRequest.prototype.send;
  const f = fixture(t, {lookup(win,finish,requested) {
    new win.Laya.HttpRequest().send('https://ol-video.sanguosha.com/api/video/getRecord?pw=fixture');
    finish(null,requested);
  }});
  f.win.Laya = {HttpRequest};
  await f.queue.sync();
  assert.equal(HttpRequest.prototype.send, original);
  assert.ok(replayWait(f.win)>10799000);
  await f.queue.sync();
  assert.deepEqual(f.calls.map(c => c[0]), ['status','lookup','status']);
});

test('portable decompressor refuses oversized output, corrupt ZIP CRC and damaged zlib checksums',async () => {
  const original = globalThis.DecompressionStream;
  try {
    globalThis.DecompressionStream = undefined;
    const body = zlibSync(new Uint8Array(5000));
    await assert.rejects(expand(body,'deflate',4999),/上限/);
    body[body.length-1] ^= 1;
    await assert.rejects(expand(body,'deflate',5000),/校验/);
    const zip = replay({packed:true});
    const directory = new DataView(zip.buffer,zip.byteOffset).getUint32(zip.length-6,true);
    zip[directory+16] ^= 1;
    await assert.rejects(unwrap(zip),/校验/);
  } finally { globalThis.DecompressionStream = original; }
});
