import { read } from '../../../shared/safe-read.js';
import { fetchFile } from './native-replay.js';
import { recordingId } from '../recording-id.js';
import { readReplay, number } from '../replay/reader.js';
import { cloudCall } from './cloud-records.js';
import { canRequestReplay, nextReplayDelay, replayWait } from './replay-clock.js';

// Only the final event and an unacknowledged file are retained. Never persist a
// session, login name, replay URL or other seats' game identifiers as metadata.
async function cache(win, key, bytes) {
  if (!win.indexedDB) return;
  return new Promise((resolve,reject) => {
    const open = win.indexedDB.open('sgs-poker-sip-v1',1);
    open.onupgradeneeded = () => open.result.createObjectStore('outbox');
    open.onerror = open.onblocked = reject;
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('outbox',bytes === undefined ? 'readonly':'readwrite');
        const store = tx.objectStore('outbox');
        const op = bytes === undefined ? store.get(key) : bytes === null ? store.delete(key) : store.put(bytes,key);
        tx.oncomplete = () => { db.close(); resolve(op.result); };
        tx.onabort = () => { db.close(); reject(Error('本地录像缓存不可用')); };
      } catch (e) { db.close(); reject(e); }
    };
  });
}

const loginName = ctx => read(() => ctx.native.manager('LoginManager','error',m => 'LoginUserName' in m).LoginUserName);

// Read just the account/game key from the client's localVideo cache. Do
// not create a database or store when running without a native video cache.
function readSavedReplay(indexedDB, key, signal) {
  let unavailable;
  return new Promise((resolve, reject) => {
    unavailable = () => reject(new Error('未找到已下载的录像，请稍后重试。'));
    if (!indexedDB || !key || signal?.aborted) return unavailable();
    const open = indexedDB.open('localVideo');
    open.onupgradeneeded = () => open.transaction.abort();
    open.onblocked = open.onerror = unavailable;
    signal?.addEventListener('abort', unavailable, { once: true });
    open.onsuccess = () => {
      const db = open.result;
      if (signal?.aborted) { db.close(); return unavailable(); }
      try {
        const tx = db.transaction('videoData', 'readonly');
        const request = tx.objectStore('videoData').get(key);
        tx.oncomplete = () => db.close();
        tx.onabort = () => { db.close(); unavailable(); };
        request.onerror = unavailable;
        request.onsuccess = () => {
          const data = request.result?.data;
          if (ArrayBuffer.isView(data)) resolve(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
          else if (Object.prototype.toString.call(data) === '[object ArrayBuffer]') resolve(new Uint8Array(data));
          else unavailable();
        };
      } catch { db.close(); unavailable(); }
    };
  }).finally(() => signal?.removeEventListener('abort', unavailable));
}

// Never enumerate the game's recordings. Only the exact key used by the
// native history row for this login and this outstanding ticket is eligible.
async function nativeFile(ctx, game, signal, current) {
  const account = loginName(ctx);
  if (!account || !ctx.window.indexedDB || !current()) return;
  const timeout = new AbortController(), stop = () => timeout.abort();
  const timer = setTimeout(stop,2000);
  signal.addEventListener('abort',stop,{once:true});
  try {
    const data = await readSavedReplay(ctx.window.indexedDB,account+'_'+game,timeout.signal);
    if (current() && !timeout.signal.aborted && loginName(ctx) === account) return data;
  } catch { /* No downloaded copy for this login. */ }
  finally { clearTimeout(timer); signal.removeEventListener('abort',stop); }
}

async function matches(bytes, game, profile, signal) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || signal.aborted) return false;
  try {
    const {events,seatClientIds} = await readReplay(bytes,signal);
    const ends = events.filter(e => e.kind === 108023);
    const end = ends[0]?.body;
    return ends.length === 1 && recordingId(end.get(14)?.at(-1)) === game &&
      number(end,1) === 47 && number(end,15) === 175 && number(end,16,2) === 2 &&
      events.some(e => e.kind === 201005) && seatClientIds.size === 3 &&
      [...seatClientIds.values()].some(id => id.padStart(10,'0') === profile);
  } catch { return false; }
}

export function deliveryQueue(ctx, token, identity, channel, valid, notify, fetchReplay = fetchFile, onStatus, onQuota) {
  const win = ctx.window, profile = String(identity).padStart(10,'0');
  const key = 'sgs:cloud:end:' + channel + ':' + profile;
  const controller = new AbortController(), signal = controller.signal;
  const current = () => !signal.aborted && valid();
  let busy = false, timer, finishing, rotation = 0, scan = 0, dirty = false, preferred;
  const rejected = new Set();
  const online = () => { if (current() && !busy && timer != null) schedule(500); };
  win.addEventListener?.('online',online);
  signal.addEventListener('abort',() => win.removeEventListener?.('online',online),{once:true});
  const progress = message => { if (current()) onStatus?.(message); };
  const call = (route,args) => cloudCall(ctx,token,route,args,signal,true,current);
  const load = () => read(() => JSON.parse(win.localStorage.getItem(key)));
  const clear = id => { if (id && load()?.id === id) read(() => win.localStorage.removeItem(key)); };
  function schedule(ms) {
    clearTimeout(timer);
    if (current()) timer = setTimeout(() => void sync(),ms);
  }
  async function status() {
    const state = await call('status',[]);
    if (!current() || state.self !== profile || state.channel !== channel) throw Error('请核对云端账号');
    if (Number.isSafeInteger(state.quota)) onQuota?.(state.quota);
    return state;
  }
  async function sync() {
    if (!current()) return;
    if (busy) { dirty = true; return; }
    clearTimeout(timer);
    timer = null;
    busy = true;
    let retry = false, delay, count = 0;
    try {
      let state = await status();
      const pending = load();
      if (pending && pending.id !== finishing) {
        if (pending.id === state.current?.id && (pending.seq == null || pending.seq === state.current.seq+1)) {
          const seq = state.current.seq+1;
          const ack = await call('append',[pending.id,seq,pending.end]);
          if (ack?.seq !== seq) throw Error('结算序号未确认');
          clear(pending.id);
          state = await status();
        }
        // A stale status or a different open game is not a receipt.
        if (state.records.some(r => r.id === pending.id && r.game === pending.end?.game)) clear(pending.id);
      }
      const missing = state.records.filter(r => !['received','review','verified'].includes(r.state));
      const cached = read(() => JSON.parse(win.localStorage.getItem(key + ':cache'))) || [];
      if (Array.isArray(cached)) for (const id of cached) {
        if (typeof id === 'string' && !missing.some(item => item.id === id)) {
          rejected.delete(id);
          await cache(win,key + ':' + id,null).catch(() => {});
        }
      }
      read(() => win.localStorage.setItem(key + ':cache',JSON.stringify(missing.map(r => r.id))));
      const unsent = load();
      retry = missing.length > 0 || !!unsent && (unsent.id === finishing || unsent.id === state.current?.id);
      count = missing.length;
      if (!count || !current()) { progress(''); return; }
      // Rotate independently of the lookup clock. A missing old file or a
      // two-hour cooldown must never block a later, already downloaded SIP.
      const fresh = missing.find(r => r.id === preferred);
      preferred = null;
      let item, bytes, link;
      const batch = Math.min(count,16);
      const local = Array.from({length:batch},(_,i) => missing[(scan+i)%count]);
      scan = (scan + batch) % count;
      if (fresh) local.unshift(fresh);
      for (const row of new Set(local)) {
        if (!current()) return;
        if (!row.id || !row.game || recordingId(row.game) !== row.game) continue;
        const slot = key + ':' + row.id;
        let data = await cache(win,slot).catch(() => null);
        if (data && !await matches(data,row.game,profile,signal)) {
          await cache(win,slot,null).catch(() => {});
          data = null;
        }
        if (!data && !rejected.has(row.id)) {
          data = await nativeFile(ctx,row.game,signal,current);
          if (!await matches(data,row.game,profile,signal)) continue;
        }
        if (data) { item = row; bytes = data; break; }
      }
      if (!current()) return;
      if (!item) {
        item = fresh || missing[rotation % count];
        if (!item?.id || !item.game || recordingId(item.game) !== item.game) return;
        const wait = replayWait(win);
        if (wait) {
          progress('待交录像 ' + count + ' 局 · ' + (wait > 60000 ? '查链冷却，继续检查本地缓存' : '等待取片，自动重试'));
          return;
        }
        if (fetchReplay === fetchFile && !canRequestReplay(win)) {
          progress('待交录像 ' + count + ' 局 · 当前环境不支持查链，继续检查本地缓存');
          return;
        }
        rotation = missing.indexOf(item) + 1;
        progress('待交录像 ' + count + ' 局 · 正在自动取片');
        const download = new AbortController(), stop = () => download.abort();
        const deadline = setTimeout(stop,25000);
        signal.addEventListener('abort',stop,{once:true});
        try { bytes = await fetchReplay(ctx,item.game,download.signal,current,url => { link = url; }); }
        finally { clearTimeout(deadline); signal.removeEventListener('abort',stop); }
        if (!current()) return;
        if (!await matches(bytes,item.game,profile,signal)) {
          progress('待交录像 ' + count + ' 局 · ' + (bytes ? '验片未通过' : '本机暂无原片') + '，自动重试');
          return;
        }
      }
      if (!current()) return;
      const cacheKey = key + ':' + item.id;
      await cache(win,cacheKey,bytes).catch(() => {});
      if (!current()) return;
      // Direct upload does not wait for link registration or independent checks.
      if (link) void call('link',[item.id,link]).catch(() => {});
      progress('正在自动补交录像 · 剩余 ' + count + ' 局');
      try {
        const result = await call('upload',[item.id,bytes]);
        if (!['received','review','verified'].includes(result)) throw Error('暂未确认收件');
        await cache(win,cacheKey,null).catch(() => {});
        retry = missing.length > 1 || !!load();
        rejected.delete(item.id);
        if (count > 1) delay = 500;
        progress(count > 1 ? '待交录像 ' + (count-1) + ' 局 · 自动补交中' : '');
        if (current() && count === 1) notify('第 ' + item.number + ' 局录像已收，' + (result === 'review' ? '等待复核' : '无需重复提交'));
      } catch(e) {
        scan = missing.indexOf(item) + 1;
        if (['record_mismatch','unsupported'].includes(e.code)) {
          rejected.add(item.id);
          await cache(win,cacheKey,null).catch(() => {});
        }
        throw e;
      }
    } catch(e) {
      if (e.message === '请重新配对云端服务') {
        progress('云端会话已过期，重新配对后自动补交');
        if (current()) notify('云端会话已过期，重新配对并启用后继续补交录像');
        controller.abort();
        clearTimeout(timer);
        return;
      }
      retry = true;
      if (count) {
        progress('待交录像 ' + count + ' 局 · ' + (e.replayReason || '补交中断') + '，自动重试');
        delay = e.replayReason ? Math.min(15000,nextReplayDelay(win)) : 5000;
      }
    } finally {
      busy = false;
      if (dirty) { dirty = false; schedule(500); }
      else if (retry) schedule(delay ?? (load() ? 2000 : Math.min(15000,nextReplayDelay(win))));
    }
  }
  return {
    sync,
    wake() { if (!busy && timer == null) schedule(0); },
    save(id,game,result,award,stats,final) {
      if (!current()) return;
      finishing = id;
      const data = final || {end:{kind:'end',reason:'interrupted',game,result,award,stats}};
      read(() => win.localStorage.setItem(key,JSON.stringify({id,...data})));
      schedule(12000);
    },
    settled(id) { preferred = id; finishing = null; clear(id); schedule(500); },
    discard(id) { if (finishing === id) { finishing = null; clear(id); } },
    failed() { finishing = null; schedule(2000); },
    close() { clearTimeout(timer); controller.abort(); },
  };
}
