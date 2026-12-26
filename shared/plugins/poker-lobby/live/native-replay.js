import { ResourceScope } from '../../../core/resources.js';
import { read } from '../../../shared/safe-read.js';
import { MAX_FILE_BYTES } from '../../../shared/replay-file.js';
import { replayCooldown, replayFetch, replayRequest } from './replay-clock.js';

const supports = m => !m?.destroyed && (typeof m?.RequestRecord === 'function' ||
  typeof m?.GetSevenDayRecordFromPhp === 'function');
export function recordManager(ctx) {
  // The classic client registers the recording manager for both close
  // and error on its own server proxy. Some builds expose only managerList.
  const proxy = read(() => ctx.game.getServerProxy());
  for (const event of ['close','error',20256,'DbsClientGetaccmd5Rep']) {
    const list = read(() => proxy._events[event]);
    const owner = (Array.isArray(list) ? list : [list]).find(h => supports(h?.caller))?.caller;
    if (owner) return owner;
  }
  const manager = read(() => ctx.native.manager('RecordManager','error',supports));
  if (supports(manager)) return manager;
  const login = read(() => ctx.native.manager('LoginManager','error',m => 'LoginUserName' in m));
  return read(() => login.constructor.managerList.find(supports));
}

// The game's callback only exposes JSON or null. Observe status and timing
// at the native HTTP layer, leaving the game's request and credentials alone.
function observeLookup(scope, win, sent, state) {
  const proto = read(() => win.Laya.HttpRequest.prototype);
  if (typeof proto?.send !== 'function') return;
  scope.patch(proto,'send',original => function (...args) {
    if (typeof args[0] === 'string' && args[0].startsWith('https://ol-video.sanguosha.com/api/video/getRecord?')) {
      const http = read(() => this.http);
      read(sent);
      // Some Conch HTTP wrappers expose the final status only when the
      // game's callback fires, without browser-style event listeners.
      state.sample = () => {
        const response = read(() => this.http) || http;
        const status = Number(read(() => response.status));
        if (!status || state.status === 405) return;
        state.status = status;
        if (status === 405)
          read(() => replayCooldown(win,read(() => response.getResponseHeader('Retry-After')) || ''));
      };
      if (http?.addEventListener) {
        const sample = state.sample;
        const observe = () => {
          if (http.readyState !== 4) return;
          http.removeEventListener?.('readystatechange',observe);
          sample();
        };
        // A 405 still counts if the user disabled the plugin in flight.
        http.addEventListener('readystatechange',observe,true);
      }
    }
    return Reflect.apply(original,this,args);
  });
}

function nativeLookup(ctx, manager, game, signal, current, sent) {
  return new Promise((resolve,reject) => {
    const scope = new ResourceScope(), caller = {destroyed:false}, state = {status:0};
    const finish = (reply,id) => {
      if (caller.destroyed) return;
      caller.destroyed = true;
      state.sample?.();
      scope.dispose();
      if (!current() || signal.aborted || String(id) !== game) return resolve({status:0});
      // The native listener has already applied any observed 405 cooldown.
      resolve({status:state.status === 405 ? 0 : state.status || (reply ? 200 : 0),reply});
    };
    scope.listen(signal,'abort',() => finish(null,game));
    scope.timeout(() => finish(null,game),18000);
    try {
      observeLookup(scope,ctx.window,sent,state);
      if (typeof manager.GetSevenDayRecordFromPhp === 'function') {
        // Remake uses the native account and area to request a URL, then binds
        // these two callbacks on its receiver. Keep the normal cache/download
        // UI untouched and never forward the composite login key to the cloud.
        const user = read(() => ctx.native.manager('LoginManager','error',m => 'LoginUserName' in m).LoginUserName);
        if (!user || typeof user !== 'string' || !current()) return finish(null,game);
        manager.GetSevenDayRecordFromPhp.call({
          getRecordPathResult(key, reply) { finish(key === user + '_' + game ? reply : null,game); },
          getRecordPathError() { finish(null,game); },
        }, game);
      } else manager.RequestRecord(game,caller,finish);
    } catch (error) {
      caller.destroyed = true;
      scope.dispose();
      reject(error);
    }
  });
}

const failure = reason => Object.assign(Error('录像暂不可用'),{replayReason:reason});
export async function fetchFile(ctx, game, signal, current, onLink) {
  const manager = recordManager(ctx);
  if (!manager) throw failure('等待游戏录像服务');
  const proxy = read(() => ctx.game.getServerProxy());
  if (!proxy || proxy.IsOffline) throw failure('等待游戏连接');
  const connection = proxy?.ConnId;
  const active = () => !signal.aborted && current() && proxy === read(() => ctx.game.getServerProxy()) &&
    proxy?.ConnId === connection && !proxy?.IsOffline && supports(manager);
  const result = await replayRequest(ctx.window,signal,true,active,
    sent => nativeLookup(ctx,manager,game,signal,active,sent));
  if (!active() || !result) return;
  const {status,reply} = result;
  if (status !== 200 || !reply) throw failure('未取得录像地址');
  if (reply.code !== 0 && reply.code !== '0') {
    const code = /^-?\d{1,6}$/.test(String(reply.code)) ? '（' + reply.code + '）' : '';
    throw failure('官方未返回录像' + code);
  }
  const url = reply.data?.record_url;
  if (typeof url !== 'string' || !url.startsWith('https://olgamevideofile.sanguosha.com/'))
    throw failure('录像地址无效');
  const canonical = /^https:\/\/olgamevideofile\.sanguosha\.com\/[a-f0-9]{4}\/sgs_replay_([1-9]\d{0,19})_\d{10}\.sip$/;
  const match = canonical.exec(url);
  if (!match || match[0] !== url) throw failure('录像地址无效');
  if (match[1] !== game) throw failure('录像局号不符');
  // The Android transport enforces this same URL and byte limit before
  // materializing the file. Conch has neither URL nor a ReadableStream.
  const options = { method:'GET', signal, credentials:'omit', redirect:'error', referrerPolicy:'no-referrer' };
  const response = await replayFetch(ctx.window,url,options,false,active);
  if (!active()) return;
  if (!response?.ok || response.status !== 200 || Number(response.headers.get('content-length')) > MAX_FILE_BYTES)
    throw failure('录像下载未完成');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!active()) return;
  if (!bytes.length || bytes.length > MAX_FILE_BYTES) throw failure('录像下载未完成');
  onLink?.(url);
  return bytes;
}
