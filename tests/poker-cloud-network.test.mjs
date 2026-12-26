import test from 'node:test';
import assert from 'node:assert/strict';
import { ResourceScope } from '../shared/core/resources.js';
import { createCloudFetch } from '../userscript/poker-cloud/network.mjs';

const root = 'https://sgsol.qdbyh.cn/inference/v1/';
const file = 'https://olgamevideofile.sanguosha.com/abc0/sgs_replay_1234_1111111111.sip';
const token = 'a'.repeat(64);
const headers = { 'Content-Type': 'application/json', 'X-Plugin-Version': '0.3.120' };
const auth = { ...headers, Authorization: 'Bearer ' + token };
const request = { method: 'POST', headers: auth, body: '[]' };
const upload = bytes => ({ method: 'POST', headers: { ...auth, 'Content-Type': 'application/octet-stream', 'X-Ticket': 'ticket_1' }, body: bytes });

function native(t) {
  const scope = new ResourceScope(), calls = [], buffers = new Map(), sent = [];
  let sequence = 0;
  const win = {
    conchConfig: { getOS: () => 'Conch-android' },
    PlatformClass: { createClass: name => {
      assert.equal(name, 'tools.sgsol.channel4399.ToolboxBridge');
      return { call(method, ...args) {
        calls.push([method, ...args]);
        switch (method) {
          case 'supportsPokerCloud': return true;
          case 'preparePokerCloud': return ++sequence;
          case 'appendPokerUpload':
            sent.push(Buffer.from(args[1], 'base64'));
            return true;
          case 'startPokerCloud': return true;
          case 'readPokerCloud': return buffers.get(args[0]).subarray(args[1], args[1] + 24576).toString('base64');
          case 'cancelPokerCloud': buffers.delete(args[0]); return;
          default: throw Error('Unexpected method');
        }
      } };
    } },
    fetch() { assert.fail('Conch must use the inference bridge'); },
  };
  const fetch = createCloudFetch({ window: win, scope });
  t.after(() => scope.dispose());
  function answer(id, bytes, status = 200, header = '') {
    const data = Buffer.from(bytes);
    buffers.set(id, data);
    win.__sgsolPokerCloudReply(id, status, data.length, header);
  }
  return { fetch, calls, win, scope, sent, answer };
}

test('旧 APK 明确不可用，不尝试借用普通同步和战绩桥', () => {
  for (const call of [() => false, () => { throw Error('missing'); }]) {
    const window = { conch: true, PlatformClass: { createClass: () => ({ call }) }, fetch() {} };
    assert.equal(createCloudFetch({ window }), null);
  }
});

test('浏览器只允许指定路由并限定请求头、凭据和重定向', async t => {
  const scope = new ResourceScope();
  t.after(() => scope.dispose());
  const fetch = createCloudFetch({ scope, window: { fetch: (url, options) => ({ url, options }) } });
  const post = await fetch(root + 'begin', { ...request, redirect: 'follow', credentials: 'include',
    headers: { ...auth, Cookie: 'not-sent' } });
  assert.equal(post.options.redirect, 'error');
  assert.equal(post.options.credentials, 'omit');
  assert.equal(post.options.referrerPolicy, 'no-referrer');
  assert.deepEqual(post.options.headers, auth);
  assert.deepEqual((await fetch(file)).options.headers, {});
  for (const url of [root + 'status?x=1', root + 'other', root + '../status', root.replace('.cn', '.cn.example') + 'login',
    root + 'login', root + 'poll', file]) await assert.rejects(fetch(url, request));
  for (const url of [file + '?ticket=x', file + '#x', file.replace('com', 'com.evil'), file.replace('https:', 'http:'),
    file.replace('https://', 'https://user@'), file.replace('com/', 'com:443/')]) await assert.rejects(fetch(url));
  await assert.rejects(fetch(root + 'status', { ...request, headers }));
  await assert.rejects(fetch(root + 'upload', upload(new Uint8Array(12582913))));
});

test('安卓并发配对与请求按编号返回，保留云端状态码并隐藏请求体', async t => {
  const { calls, fetch, answer } = native(t);
  const first = fetch(root + 'login', { ...request, headers });
  const second = fetch(root + 'decide', request);
  assert.deepEqual(calls[1], ['preparePokerCloud', root + 'login', '', '0.3.120', '', 0]);
  assert.deepEqual(calls[3], ['preparePokerCloud', root + 'decide', token, '0.3.120', '', 0]);
  answer(2, JSON.stringify({ error: '繁忙' }), 409);
  answer(1, '{"pending":true}');
  const result = await second;
  assert.equal(result.ok, false);
  assert.equal(result.status, 409);
  assert.deepEqual(await result.json(), { error: '繁忙' });
  assert.deepEqual(await (await first).json(), { pending: true });
  const redirect = fetch(root + 'status', request);
  answer(3, '', 302);
  await assert.rejects(redirect, /云端请求失败/);
});

test('SIP 文件按原字节分片下载和上传，下载没有认证信息', async t => {
  for (const extra of [1, 2, 3]) {
    const { calls, sent, fetch, answer } = native(t);
    const original = Buffer.from(Uint8Array.from({ length: 24576 + extra }, (_, i) => 255 - i % 256));
    const incoming = fetch(file);
    assert.deepEqual(calls[1], ['preparePokerCloud', file, '', '', '', 0]);
    answer(1, original, 200, '120');
    const result = await incoming;
    assert.equal(result.headers.get('Retry-After'), '120');
    assert.equal(result.headers.get('content-length'), String(original.length));
    assert.deepEqual(Buffer.from(await result.arrayBuffer()), original);
    const outgoing = fetch(root + 'upload', upload(original));
    assert.deepEqual(calls.find(c => c[1] === root + 'upload'),
      ['preparePokerCloud', root + 'upload', token, '0.3.120', 'ticket_1', original.length]);
    assert.deepEqual(Buffer.concat(sent), original);
    answer(2, '"received"');
    assert.equal(await (await outgoing).json(), 'received');
  }
});

test('取消、超过大小、停用与迟到回复都不会被交给后续请求', async t => {
  const { win, calls, scope, fetch } = native(t);
  const controller = new AbortController();
  const waiting = fetch(file, { signal: controller.signal });
  controller.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  win.__sgsolPokerCloudReply(1, 200, 100);
  const large = fetch(file);
  win.__sgsolPokerCloudReply(2, 200, 12582913);
  await assert.rejects(large, /云端请求失败/);
  const third = fetch(root + 'upload', upload(new Uint8Array(500000)));
  scope.dispose();
  await assert.rejects(third, { name: 'AbortError' });
  assert.equal(win.__sgsolPokerCloudReply, undefined);
  assert.deepEqual(calls.filter(([name]) => name === 'cancelPokerCloud').map(c => c[1]), [1, 2, 3]);
  assert.equal(calls.some(([name]) => name === 'readPokerCloud'), false);
  assert.equal(calls.some(([name, id]) => name === 'startPokerCloud' && id === 3), false);
});

test('多个调用方共享原生回复入口，最后一个作用域退出后移除', async t => {
  const { win, scope, answer } = native(t);
  const other = new ResourceScope();
  t.after(() => other.dispose());
  const fetch = createCloudFetch({ window: win, scope: other });
  const requestB = fetch(root + 'status', request);
  scope.dispose();
  answer(1, '{}');
  assert.deepEqual(await (await requestB).json(), {});
  other.dispose();
  assert.equal(win.__sgsolPokerCloudReply, undefined);
});
