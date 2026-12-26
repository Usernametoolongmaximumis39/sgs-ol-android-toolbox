import { cloudCall } from '../../shared/plugins/poker-lobby/live/cloud-records.js';
import { pauseCloud } from '../../shared/plugins/poker-lobby/live/cloud-retry.js';
import { settlementId } from '../../shared/plugins/poker-lobby/recording-id.js';

const limits = [1, 3, 5, 10, 0];
export const validPlan = plan => limits.includes(plan?.limit) && ['A','B','C'].includes(plan.scheme);

// A reservation belongs to one native matching attempt. It cannot authorize a
// second table, a manual match, another connection, or a replacement account.
export function createSeries({ runtime, ctx, account, channel, token, plan, valid, delivery,
  createLobby, publish, watch, done }) {
  const { limit, scheme } = plan;
  const proxy = ctx.game.getServerProxy(), connection = proxy?.ConnId;
  const seen = new Set();
  let attempt, finished = false, stopping = false, last = false;
  let games = 0, wins = 0, beans = 0;
  const bound = () => valid() && proxy && proxy === ctx.game.getServerProxy() && proxy.ConnId === connection &&
    !proxy.IsOffline && proxy.ConnectedSucess1 !== false;
  const active = a => !!a && a === attempt && !finished && !stopping && bound();
  const record = () => ({ games, wins, beans, limit, scheme });
  function release(a) {
    const id = a?.reservation;
    if (!id) return;
    a.reservation = null;
    if (valid()) void cloudCall(ctx, token, 'wait', [{ release: id }], ctx.scope.signal, false, valid).catch(() => {});
  }
  function retire() {
    const a = attempt;
    attempt = null;
    if (!a) return;
    a.abort.abort();
    release(a);
    a.lobby.dispose();
  }
  function finish(status) {
    if (finished) return;
    finished = true;
    retire();
    done(status, record());
  }
  function stop(reason = '已停止连打。') {
    if (finished || stopping) return;
    const a = attempt;
    if (a?.phase !== 'matching' || !bound()) return finish(reason);
    stopping = true;
    a.stopped = Date.now();
    a.abort.abort();
    release(a);
    publish({ phase: 'cancelling', status: '正在取消本次匹配…' });
    try { a.lobby.cancel(); } catch { finish('请检查游戏内匹配状态，已停止连打。'); }
  }
  function afterThis() {
    if (finished || stopping || !attempt?.match) return;
    last = true;
    publish({ stopAfter: true, status: '本局结束后停止连打。' });
  }
  function schedule() {
    if (finished || stopping || !bound()) return finish('账号或连接已变化，已停止连打。');
    retire();
    const a = attempt = { lobby: createLobby(runtime, account), abort: new AbortController(), phase: 'waiting' };
    const lobby = a.lobby.view();
    if (!lobby.ready) return finish(lobby.status || '请先进入三国斗地主大厅并确认可匹配。');
    publish({ phase: 'reserving', status: '正在确认云端名额…', series: record(), automatic: true, stopAfter: false });
    return admit(a).catch(error => {
      if (!active(a)) return;
      finish(error?.code || error?.message?.startsWith('请') ? error.message : '云端名额未确认，未发起匹配。');
    });
  }
  async function admit(a) {
    const signal = a.abort.signal;
    const fresh = () => active(a) && !signal.aborted && a.phase === 'waiting';
    const call = (route, args) => cloudCall(ctx, token, route, args, signal, false, fresh);
    while (fresh()) {
      const s = await call('status', []);
      if (!fresh()) return;
      if (s.self !== account.padStart(10,'0') || s.channel !== channel) return finish('账号或渠道变化，已停止连打。');
      if (Number.isSafeInteger(s.quota)) publish({ quota:s.quota });
      if (s.current || s.pending) return finish('上一局尚未结算，已停止连打。');
      if (!Number.isSafeInteger(s.quota) || s.quota <= 0 || s.billing === 'one_game' || s.access === 'exhausted')
        return finish('可用额度不足，连打不会自动开启先用后付。');
      if (s.access === 'record_due') {
        release(a);
        delivery.wake();
        publish({ status:'等待补交录像，收件后继续匹配。' });
        await pauseCloud(3000,signal);
        continue;
      }
      if (!['ok','capacity'].includes(s.access) || s.inferenceReady === false)
        return finish('推理服务暂不可用，已停止连打。');
      const reply = await call('wait', [true]);
      if (!/^[0-9a-f-]{36}$/.test(reply.reservation)) return finish('无法核实名额，未发起匹配。');
      a.reservation = reply.reservation;
      if (!fresh()) return release(a);
      if (!Number.isSafeInteger(reply.position) || reply.position < 0)
        return finish('排队状态异常，未发起匹配。');
      if (reply.position) {
        publish({ status:'正在等待云端名额，排在第 ' + reply.position + ' 位。' });
        await pauseCloud(3000,signal);
        continue;
      }
      const start = Date.now();
      const ack = await call('wait', [{match:a.reservation}]);
      if (!fresh()) return;
      if (ack.expired || ack.position !== 0 || !Number.isSafeInteger(ack.remainingMs) ||
          ack.remainingMs > 300000 || start + ack.remainingMs - Date.now() < 260000)
        return finish('云端名额已过期，未发起匹配。');
      if (!a.lobby.view().ready) return finish('大厅状态已变化，未发起匹配。');
      a.until = start + ack.remainingMs - 10000;
      watch();
      if (!fresh()) return;
      a.phase = 'matching';
      a.started = Date.now();
      publish({ phase:'matching', status:'正在匹配第 ' + (games + 1) + ' 局…' });
      // Never retry a native call. A thrown error can follow a successful dispatch.
      try {
        if (active(a) && !a.lobby.start() && a.phase === 'matching')
          return finish(a.lobby.view().status || '游戏未开始匹配。');
      } catch { stop('匹配状态不明，请在游戏中确认。'); }
      return;
    }
  }
  function claim(match) {
    const a = attempt;
    if (!active(a) || a.phase !== 'matching' || Date.now() >= a.until ||
        match.account !== account || !a.lobby.claim(match)) {
      finish('未能核实本次匹配的牌桌，请手动操作。');
      return false;
    }
    a.match = match;
    a.phase = 'playing';
    return true;
  }
  function end(data) {
    const a = attempt;
    if (!active(a) || !a.match) return;
    if (a.phase === 'playing') {
      a.phase = 'settling';
      publish({ phase: 'settling', status: '正在核对本局结算…' });
    }
    const p = data.player;
    if (!data.settled || !p || p.seat !== a.match.selfSeat || ![0,1].includes(p.result)) return;
    const id = settlementId(data.settlement);
    if (id) {
      if (seen.has(id) || a.gameId && a.gameId !== id) return finish('收到重复或不一致的局号，已停止连打。');
      a.gameId = id;
    }
    if (!Number.isSafeInteger(p.beans)) return;
    if (a.result && (a.result.win !== (p.result === 0) || a.result.beans !== p.beans))
      return finish('结算数据不一致，已停止连打。');
    a.result = { win: p.result === 0, beans: p.beans };
  }
  function after(match, accepted) {
    const a = attempt;
    if (!active(a) || a.match !== match || a.phase !== 'settling' || !a.result || accepted !== true)
      return finish('本局结算尚未核实，已停止连打。');
    if (a.gameId) seen.add(a.gameId);
    games++;
    wins += Number(a.result.win);
    beans += a.result.beans;
    publish({ series: record() });
    if (last || games === limit) return finish('已完成 ' + games + ' 局，连打结束。');
    a.phase = 'returning';
    a.returnAt = Date.now();
    publish({ phase:'returning', status:'本局已结算，正在返回三国斗地主大厅…' });
    if (a.lobby.leave() === false) return finish('未能确认结算界面，请手动返回大厅。');
  }
  function tick() {
    const a = attempt;
    if (!a || finished) return;
    if (!bound()) return finish('账号或连接已变化，已停止连打。');
    if (a.phase === 'playing' || a.phase === 'settling') return;
    const v = a.lobby.view();
    if (a !== attempt || finished) return;
    if (stopping) {
      if (['cancelled','returned','idle'].includes(v.phase)) return finish('匹配已取消。');
      if (['failed','seated','playing'].includes(v.phase) || Date.now() - a.stopped > 15000)
        finish('已停止连打，请手动检查匹配与牌桌。');
      return;
    }
    if (v.phase === 'failed' || v.phase === 'cancelled') return finish(v.status || '游戏已停止匹配。');
    if (a.phase === 'waiting' && !v.ready) return finish('已离开匹配大厅，连打已停止。');
    if (a.phase === 'returning') {
      if (v.phase === 'returned') return schedule();
      if (Date.now() - a.returnAt > 30000) finish('未确认已回到大厅，连打已停止。');
    } else if (a.phase === 'matching') {
      if (a.native !== v.phase) { a.native = v.phase; a.since = Date.now(); }
      if (Date.now() >= a.until || Date.now() - a.since > (v.phase === 'queued' ? 180000 : 35000))
        stop('匹配超时，请核对游戏状态。');
    }
  }
  return {
    start: schedule, tick, claim, end, after, stop, afterThis,
    beans: () => attempt?.lobby.beans?.(),
    controls: match => active(attempt) && attempt.phase === 'playing' && attempt.match === match,
    admitted: () => { if (attempt?.match) attempt.reservation = null; },
    dispose() {
      if (!finished && !stopping && attempt?.phase === 'matching' && bound()) {
        try { attempt.lobby.cancel(); } catch {}
      }
      finished = true;
      retire();
    },
  };
}
