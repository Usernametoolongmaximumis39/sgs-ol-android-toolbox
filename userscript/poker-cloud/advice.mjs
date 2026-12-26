import { describeMove, modelObservation } from '../../shared/plugins/poker-lobby/live/model-view.js';

// A response belongs to one native prompt and the exact public state it saw.
// Its lifetime is independent of the journal, which must continue to settlement.
export function createAdvice(observer, cloud, current, render) {
  let pending;
  function clear() {
    if (!pending) return;
    const old = pending;
    pending = null;
    clearTimeout(old.timeout);
    clearTimeout(old.expiry);
    old.controller.abort();
    render(null);
  }
  function question(view) {
    const input = modelObservation(view);
    if (input) return { input, key: JSON.stringify([view.adviceTurn.key, input]) };
  }
  function update(view) {
    const next = current() && question(view);
    if (!next || observer.remainingMs() <= 0) return clear();
    if (pending?.key === next.key) return render(pending.hint);
    clear();
    const remaining = observer.remainingMs();
    const budget = Math.min(8500, remaining - 1600);
    if (budget < 400) return;
    const { input, key } = next;
    const controller = new AbortController();
    const job = pending = { key, controller };
    const fresh = () => pending === job && current() && observer.remainingMs() > 0 &&
      question(observer.view())?.key === key;
    const show = hint => {
      if (fresh()) render(job.hint = hint);
    };
    job.expiry = setTimeout(clear, remaining);
    job.timeout = setTimeout(() => {
      controller.abort();
      show({ title: '响应超时，请手动出牌' });
    }, budget);
    show({ title: '分析中' });
    cloud.decide(controller.signal, input, budget).then(action => {
      if (!controller.signal.aborted) show(describeMove(action, input) || { title: '暂无建议' });
    }).catch(error => {
      if (!controller.signal.aborted) show(error?.code === 'stale' ? null : { title: '暂时无法分析' });
    }).finally(() => clearTimeout(job.timeout));
  }
  return { update, clear };
}
