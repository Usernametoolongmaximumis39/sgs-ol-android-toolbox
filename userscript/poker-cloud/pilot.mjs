import { read } from '../../shared/shared/safe-read.js';
import { concealedPassKey } from '../../shared/plugins/poker-lobby/live/gu-huo.js';
import { checkedModelPlay, openingChoice, promptType } from '../../shared/plugins/poker-lobby/live/model-autoplay.js';
import { activeChoice } from '../../shared/plugins/poker-lobby/live/model-skills.js';
import { modelObservation } from '../../shared/plugins/poker-lobby/live/model-view.js';

const selected = s => s.selected?.size || s.hintPending || s.decision?.selected?.size || s.decision?.selectedOptions?.size;
const keyOf = s => s.decision?.key ?? s.adviceTurn?.key;
const keyFor = s => promptType(s) + '/' + keyOf(s);
const handoff = '，请手动操作';

// A new instance owns exactly one native table. Its only route to an action
// is the local table's validated controls, never the raw cloud response.
export function createPilot({ ctx, controls, cloud, current, notify, stop }) {
  const owner = read(() => ctx.native.account().id);
  const proxy = read(() => ctx.game.getServerProxy());
  const connection = proxy?.ConnId;
  const sent = new Set();
  let pending, scheduled, closed = false, submitting = false;
  let plays = 0, total = 0, concealedPasses = 0;
  function metrics() {
    return { taking: !closed, plays, total, concealedPasses, recoveries: 0 };
  }
  function cancel() {
    const job = pending;
    pending = null;
    if (!job) return;
    clearTimeout(job.timer);
    job.controller.abort();
  }
  function dispose() {
    if (closed) return;
    closed = true;
    clearTimeout(scheduled);
    cancel();
    ctx.scope.signal.removeEventListener('abort', dispose);
  }
  ctx.scope.signal.addEventListener('abort', dispose, { once: true });
  function fail(reason) {
    if (closed) return;
    dispose();
    stop(reason + handoff);
  }
  function bound() {
    return !closed && !ctx.scope.closed && read(() => current() && owner && owner === ctx.native.account().id
      && proxy && proxy === ctx.game.getServerProxy() && connection === proxy.ConnId
      && proxy.ConnectedSucess1 === true && !proxy.IsOffline && !ctx.game.isReplay?.());
  }
  function readTable() {
    if (!bound()) return fail('账号或连接已变化');
    const s = read(() => controls.read());
    if (!s || s.leaving) return fail('当前牌桌不可用');
    if (s.ended) return dispose();
    if (s.trustee || s.trusteePending) return fail('检测到原生托管');
    return s;
  }
  function question(s) {
    if (s.pending || (!s.decision && !s.adviceTurn)) return;
    const key = keyOf(s), kind = promptType(s), unique = keyFor(s);
    if (sent.has(unique)) return;
    // The table retains its own selected cards until the server replies.
    if (selected(s)) return fail('检测到手动选择');
    if (!key || !controls.can(kind, key)) return fail('询问已失效');
    const remaining = controls.remainingMs(key);
    if (!Number.isFinite(remaining) || remaining <= 550) return fail('操作时间不足');
    let plan, input, pass;
    if (s.decision) {
      // Use the stable opening policy and local, allowlisted skill dialogs.
      // There is no currency, store or general replacement action here.
      plan = openingChoice(s, true, true);
    } else {
      input = modelObservation(s);
      if (input) plan = activeChoice(s, input, controls.preview);
      else if ((pass = concealedPassKey(s))) plan = { kind: 'pass', label: '不出' };
    }
    if (!plan && !input) return fail('当前选项或手牌无法核实');
    const stamp = JSON.stringify([unique, plan, input, pass, s.phase, s.selectionContext,
      s.decision, s.bidding, s.hand, s.completeHand, s.seats.map(p => [p.id,p.role,p.count,p.showSeat,p.generalId])]);
    return { kind, key, unique, stamp, plan, input, pass, remaining };
  }
  function fresh(job) {
    if (closed || job !== pending) return;
    const s = readTable();
    const q = s && read(() => question(s));
    if (!q || q.stamp !== job.stamp) return fail('原询问或牌面已变化');
    return q;
  }
  function submit(job, plan) {
    if (!fresh(job)) return;
    // The native client can dispatch a reply synchronously inside send().
    // Consume the key first. Even a missing/ambiguous reply must not retry.
    sent.add(job.unique);
    cancel();
    submitting = true;
    const ok = read(() => controls.send(plan, job.kind, job.key));
    submitting = false;
    if (ok !== true) return fail('游戏未确认操作');
    total++;
    if (job.kind === 'play' && plan.kind !== 'active') plays++;
    if (job.pass) concealedPasses++;
    if (!closed) notify('连打中 · ' + plan.label);
  }
  function queue(job, plan) {
    const q = fresh(job);
    if (!q) return;
    const delay = Math.max(0, Math.min(plan.kind === 'active' ? 350 : 850, q.remaining - 750));
    job.timer = setTimeout(() => submit(job, plan), delay);
  }
  async function decide(job) {
    const budget = Math.min(8500, job.remaining - 1600);
    if (budget < 400) return fail('推理时间不足');
    const deadline = Date.now() + budget;
    job.timer = setTimeout(() => { if (job === pending) fail('云端推理超时'); }, budget);
    notify('连打中 · 正在分析出牌');
    try {
      if (!fresh(job)) return;
      const action = await cloud.decide(job.controller.signal, job.input, budget);
      if (closed || job !== pending) return;
      clearTimeout(job.timer);
      if (Date.now() >= deadline) return fail('云端推理超时');
      const plan = checkedModelPlay(job.input, action?.move);
      if (!plan) return fail('云端出牌无法通过本地校验');
      const label = plan.kind === 'pass' ? '不出' : plan.kind === 'skill' ? '技能出牌' : '出牌';
      queue(job, { ...plan, label });
    } catch {
      if (job === pending) fail('云端推理中断');
    }
  }
  function observe() {
    scheduled = null;
    if (closed || submitting) return;
    const s = readTable();
    if (!s) return;
    let q;
    try { q = question(s); }
    catch { return fail('无法读取当前询问'); }
    if (pending) {
      if (q?.stamp !== pending.stamp) fail('原询问或牌面已变化');
      return;
    }
    if (!q || closed) return;
    const job = pending = { ...q, controller: new AbortController() };
    if (q.plan) queue(job, q.plan);
    else void decide(job);
  }
  function update(view, type, data) {
    if (closed) return;
    if (type === 'end' || view?.ended || type === 'surrender' && data?.opponent && data.accepted) return dispose();
    if (type === 'trustee' && data?.seat === view?.selfSeat && (data.enabled || data.pending)) return fail('检测到原生托管');
    if (type === 'ack' && !data?.accepted) return fail('服务器未接受操作');
    if (type === 'general-options' && data?.replacement) return fail('选将已变化');
    if (['general-options','bid-turn','turn'].includes(type) && data?.seat === view?.selfSeat) {
      if (!data?.actionable || !data.optionKey) return fail('未取得有效操作权限');
      if (type === 'turn' && !view?.completeHand) return fail('本人手牌不完整');
    }
    if (type === 'prompt-expired') return fail('询问已过期');
    if (type === 'manual-operation') return fail('检测到手动操作');
    if (['unavailable','snapshot','sync','surrender'].includes(type)) return fail('牌桌状态已变化');
    // Wait until all projections of the same native packet have settled.
    if (scheduled == null) scheduled = setTimeout(observe, 0);
  }
  return { update, metrics, dispose };
}
