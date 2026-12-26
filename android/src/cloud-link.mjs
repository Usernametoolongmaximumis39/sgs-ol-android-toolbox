const chunkSize = 12000;
const maxChunks = 3000;

export function createCloudLink(window, send, handlers) {
  let sequence = 0, partial, expiry;
  const newQueue = () => ({ bytes: 0, tail: Promise.resolve() });
  let queue = newQueue();
  const pending = new Map(), running = new Map();

  // The receiver has a single partial message. Serialize data transfers, yielding
  // between batches; standalone control packets can still cancel a running job.
  async function transmit(message, signal) {
    const json = JSON.stringify(message);
    if (message.kind === 'cancel') { send({ type: 'cloud', message }); return; }
    const current = queue;
    const limit = (chunkSize - 1) * maxChunks;
    if (json.length > limit || current.bytes + json.length > limit * 2) throw new Error('同步记录太大，请分批处理');
    current.bytes += json.length;
    const task = current.tail.then(async () => {
      const stopped = () => current !== queue || signal?.aborted || (message.kind === 'request' && !pending.has(message.id));
      if (stopped()) return;
      if (json.length <= chunkSize) { send({ type: 'cloud', message: JSON.parse(json) }); return; }
      for (let start = 0, index = 0; start < json.length; index++) {
        if (stopped()) {
          if (current === queue && index) send({ type: 'cloud', message: { kind: 'discard' } });
          return;
        }
        let end = Math.min(start + chunkSize, json.length);
        if (end < json.length && json.charCodeAt(end - 1) >= 0xd800 && json.charCodeAt(end - 1) <= 0xdbff) end--;
        send({ type: 'cloudChunk', index, last: end === json.length, text: json.slice(start, end) });
        start = end;
        if (start < json.length && index % 4 === 3) await new Promise(resolve => window.setTimeout(resolve, 0));
      }
    });
    current.tail = task.catch(() => {});
    try { await task; } finally { current.bytes -= json.length; }
  }

  async function handle({ kind, id, method, args, result, error }) {
    if (kind === 'discard') { window.clearTimeout(expiry); partial = undefined; return; }
    if (kind === 'reply') {
      pending.get(id)?.(error ? new Error(error) : null, result);
      return;
    }
    if (kind === 'cancel') { running.get(id)?.abort(); return; }
    if (kind !== 'request' || !Number.isSafeInteger(id) || !Object.prototype.hasOwnProperty.call(handlers, method) ||
      !Array.isArray(args) || running.has(id)) return;
    const job = new AbortController();
    running.set(id, job);
    try {
      const value = await handlers[method](args, job.signal);
      if (!job.signal.aborted) await transmit({ kind: 'reply', id, result: value }, job.signal);
    } catch (failure) {
      if (!job.signal.aborted) await transmit({ kind: 'reply', id, error: String(failure?.message || '同步失败').slice(0, 512) }).catch(() => {});
    } finally { if (running.get(id) === job) running.delete(id); }
  }

  return {
    request(method, args, signal) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(signal.reason); return; }
        const id = ++sequence;
        const timer = window.setTimeout(() => abort(new Error('同步处理超时，请重试')), 180000);
        function finish(error, result) {
          if (!pending.delete(id)) return;
          window.clearTimeout(timer);
          signal?.removeEventListener('abort', cancel);
          if (error) reject(error);
          else resolve(result);
        }
        function abort(error) {
          finish(error);
          void transmit({ kind: 'cancel', id }).catch(() => {});
        }
        const cancel = () => abort(signal.reason || new Error('同步已取消'));
        pending.set(id, finish);
        signal?.addEventListener('abort', cancel, { once: true });
        void transmit({ kind: 'request', id, method, args }, signal).catch(finish);
      });
    },
    receive(packet) {
      if (packet?.type === 'cloud') { void handle(packet.message ?? {}); return; }
      if (packet?.type !== 'cloudChunk') return;
      const { index, last, text } = packet;
      if (index === 0) {
        window.clearTimeout(expiry);
        partial = [];
        expiry = window.setTimeout(() => { partial = undefined; }, 180000);
      }
      if (!partial || index !== partial.length || index >= maxChunks || typeof text !== 'string' || text.length > chunkSize) {
        window.clearTimeout(expiry);
        partial = undefined;
        return;
      }
      partial.push(text);
      if (!last) return;
      window.clearTimeout(expiry);
      const json = partial.join('');
      partial = undefined;
      try { void handle(JSON.parse(json)); } catch { /* A stale view can interrupt a message. */ }
    },
    reset() {
      const interrupted = queue.bytes > 0;
      queue = newQueue();
      if (interrupted) {
        try { send({ type: 'cloud', message: { kind: 'discard' } }); } catch { /* View already gone. */ }
      }
      window.clearTimeout(expiry);
      partial = undefined;
      for (const finish of pending.values()) finish(new Error('同步界面已重载，请重试'));
      for (const job of running.values()) job.abort();
      running.clear();
    },
  };
}
