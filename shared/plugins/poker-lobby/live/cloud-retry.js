// Only used for repeatable cloud operations. Never wrap a native game send,
// pairing challenge, replay lookup or upload in this loop.
export function pauseCloud(ms, signal) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve();
    const wake = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', wake);
      resolve();
    };
    const timer = setTimeout(wake, ms);
    signal?.addEventListener('abort', wake, { once: true });
  });
}

export async function retryCloud(run, valid, signal, budget, waiting) {
  const until = Date.now() + budget;
  let delay = 600;
  while (valid() && !signal?.aborted) {
    try { return await run(); }
    catch (e) {
      if (!e?.transient || !valid() || signal?.aborted || Date.now() >= until) throw e;
      waiting?.(e);
      // Give an unstable connection its last opportunity without starting
      // another request on the deadline or falling back seconds too early.
      const left = until - Date.now();
      await pauseCloud(left <= 600 ? left : Math.min(delay,left - 350), signal);
      if (Date.now() >= until) throw e;
      delay = Math.min(3000, delay * 2);
    }
  }
  throw Error('请求已取消');
}
