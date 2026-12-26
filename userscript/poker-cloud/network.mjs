const CLOUD = 'https://sgsol.qdbyh.cn/inference/v1/';
const endpoints = new Set(['login', 'poll', 'status', 'wait', 'begin', 'append', 'decide', 'suspend', 'history', 'link', 'upload']);
const replay = /^https:\/\/olgamevideofile\.sanguosha\.com\/[a-f0-9]{4}\/sgs_replay_[1-9]\d{0,19}_\d{10}\.sip$/;
const MAX_REPLAY = 12 * 1024 * 1024;
const MAX_JSON = 1024 * 1024;
const CHUNK = 24 * 1024;
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const ports = new WeakMap();
const aborted = () => Object.assign(Error('云端请求已取消'), { name: 'AbortError' });
const failed = () => Error('云端请求失败');

// Conch does not consistently expose URL, Headers, atob or btoa. Pass only
// bounded chunks over PlatformClass and never interpolate response text in JS.
function encode(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | (bytes[i + 2] | 0);
    text += alphabet[n >>> 18] + alphabet[(n >>> 12) & 63]
      + (i + 1 < bytes.length ? alphabet[(n >>> 6) & 63] : '=')
      + (i + 2 < bytes.length ? alphabet[n & 63] : '=');
  }
  return text;
}

function decode(text, bytes, offset) {
  const size = Math.min(CHUNK, bytes.length - offset);
  if (typeof text !== 'string' || text.length !== Math.ceil(size / 3) * 4) throw failed();
  const padding = (3 - size % 3) % 3;
  if (padding && !text.endsWith('='.repeat(padding))) throw failed();
  let acc = 0, bits = 0;
  for (let i = 0; i < text.length - padding; i++) {
    const value = alphabet.indexOf(text[i]);
    if (value < 0) throw failed();
    acc = (acc << 6) | value;
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes[offset++] = acc >>> bits; }
  }
}

function validate(url, options) {
  if (typeof url !== 'string') throw failed();
  if (replay.test(url)) {
    if ((options.method ?? 'GET') !== 'GET' || options.body != null || options.headers != null) throw failed();
    return { download: true, headers: {}, token: '', version: '', ticket: '' };
  }
  const path = url.startsWith(CLOUD) && url.slice(CLOUD.length);
  if (options.method !== 'POST' || !endpoints.has(path)) throw failed();
  const upload = path === 'upload', login = path === 'login' || path === 'poll';
  const h = options.headers ?? {}, version = h['X-Plugin-Version'];
  const content = upload ? 'application/octet-stream' : 'application/json';
  const auth = h.Authorization ?? '', ticket = h['X-Ticket'] ?? '';
  if (h['Content-Type'] !== content || typeof version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version)
    || typeof auth !== 'string' || (login ? auth !== '' : !/^Bearer [0-9a-f]{64}$/.test(auth))
    || typeof ticket !== 'string' || (upload ? !/^[A-Za-z0-9_-]{1,128}$/.test(ticket) : ticket !== '')) throw failed();
  const { body } = options;
  if (upload ? !(body instanceof Uint8Array) || !body.length || body.length > MAX_REPLAY
    : typeof body !== 'string' || !body || body.length > MAX_JSON) throw failed();
  const headers = { 'Content-Type': content, 'X-Plugin-Version': version };
  if (auth) headers.Authorization = auth;
  if (upload) headers['X-Ticket'] = ticket;
  return { upload, headers, version, token: auth.slice(7), ticket };
}

function nativePort(win) {
  if (ports.has(win)) return ports.get(win);
  try {
    const bridge = win.PlatformClass.createClass('tools.sgsol.channel4399.ToolboxBridge');
    if (bridge.call('supportsPokerCloud') !== true) return null;
    const jobs = new Map();
    const receive = (id, ...args) => jobs.get(id)?.(...args);
    const port = { jobs, receive, users: 0, call: (method, ...args) => bridge.call(method, ...args) };
    win.__sgsolPokerCloudReply = receive;
    ports.set(win, port);
    return port;
  } catch { return null; }
}

function nativeRequest(runtime, port, url, req, { body, signal }) {
  const { jobs, call } = port, scope = runtime.scope;
  const limit = req.download ? MAX_REPLAY : MAX_JSON;
  return new Promise((resolve, reject) => {
    let id, timer, receiving = false, done = false;
    function finish(error, value) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      scope.signal.removeEventListener('abort', cancel);
      if (id) {
        jobs.delete(id);
        try { call('cancelPokerCloud', id); } catch { /* Native expiry also releases buffers. */ }
      }
      if (error) reject(error);
      else resolve(value);
    }
    const cancel = () => finish(aborted());
    const pause = () => new Promise(resume => setTimeout(resume, 0));
    async function receive(status, length, retryAfter) {
      if (receiving || done) return;
      receiving = true;
      try {
        if (!Number.isInteger(status) || status < 200 || status > 599 || (status >= 300 && status < 400)
          || !Number.isSafeInteger(length) || length < 0 || length > limit) throw failed();
        const data = new Uint8Array(length);
        for (let i = 0; i < length; i += CHUNK) {
          if (i && i % (CHUNK * 16) === 0) await pause();
          if (done) return;
          decode(call('readPokerCloud', id, i), data, i);
        }
        finish(null, {
          status, ok: status >= 200 && status < 300,
          headers: { get(name) {
            switch (String(name).toLowerCase()) {
              case 'content-length': return String(length);
              case 'retry-after': return retryAfter || null;
              default: return null;
            }
          } },
          arrayBuffer: async () => data.buffer,
          json: async () => JSON.parse(new TextDecoder().decode(data)),
        });
      } catch { finish(failed()); }
    }
    async function start() {
      if (signal?.aborted || scope.closed || scope.signal.aborted) return cancel();
      const next = call('preparePokerCloud', url, req.token, req.version, req.ticket, req.upload ? body.length : 0);
      if (!Number.isSafeInteger(next) || next < 1 || jobs.has(next)) throw failed();
      id = next;
      jobs.set(id, receive);
      signal?.addEventListener('abort', cancel, { once: true });
      scope.signal.addEventListener('abort', cancel, { once: true });
      timer = setTimeout(() => finish(failed()), req.upload ? 35000 : req.download ? 25000 : 7500);
      if (req.upload) for (let i = 0; i < body.length; i += CHUNK) {
        if (i && i % (CHUNK * 16) === 0) await pause();
        if (done) return;
        if (call('appendPokerUpload', id, encode(body.subarray(i, i + CHUNK))) !== true) throw failed();
      }
      if (call('startPokerCloud', id, req.upload || req.download ? '' : body) !== true) throw failed();
    }
    start().catch(() => finish(failed()));
  });
}

// Old APKs have no inference bridge. XHR cannot enforce redirect: 'error'
// for a bearer-authenticated request, so leave cloud suggestions unavailable.
export function createCloudFetch(runtime) {
  const win = runtime.window;
  const native = win.conchConfig?.getOS?.() === 'Conch-android' || !!win.conch;
  const port = native && nativePort(win);
  if (native ? !port : typeof win.fetch !== 'function') return null;
  if (port) {
    port.users++;
    runtime.scope.add(() => {
      if (--port.users) return;
      if (win.__sgsolPokerCloudReply === port.receive) delete win.__sgsolPokerCloudReply;
      ports.delete(win);
    });
  }
  return async (url, options = {}) => {
    const req = validate(url, options);
    if (options.signal?.aborted || runtime.scope.closed) throw aborted();
    if (port) return nativeRequest(runtime, port, url, req, options);
    return win.fetch(url, {
      method: req.download ? 'GET' : 'POST', headers: req.headers, body: options.body, signal: options.signal,
      credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', mode: 'cors', cache: 'no-store',
    });
  };
}
