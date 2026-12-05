const chunkSize = 12000;
const maxChunks = 3000;

export function createCloudLink(window, send, handlers) {
  let sequence = 0, partial;
  const pending = new Map(), running = new Map();

  function transmit(message) {
    const json = JSON.stringify(message);
    if (json.length > (chunkSize - 1) * maxChunks) throw new Error('同步记录太大，请分批处理');
    if (json.length <= chunkSize) { send({ type: 'cloud', message }); return; }
    for (let start = 0, index = 0; start < json.length; index++) {
      let end = Math.min(start + chunkSize, json.length);
      if (end < json.length && json.charCodeAt(end - 1) >= 0xd800 && json.charCodeAt(end - 1) <= 0xdbff) end--;
      send({ type: 'cloudChunk', index, last: end === json.length, text: json.slice(start, end) });
      start = end;
    }
  }

  async function handle({ kind, id, method, args, result, error }) {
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
      if (!job.signal.aborted) transmit({ kind: 'reply', id, result: value });
    } catch (failure) {
      if (!job.signal.aborted) transmit({ kind: 'reply', id, error: String(failure?.message || '同步失败').slice(0, 512) });
    } finally { running.delete(id); }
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
          transmit({ kind: 'cancel', id });
        }
        const cancel = () => abort(signal.reason || new Error('同步已取消'));
        pending.set(id, finish);
        signal?.addEventListener('abort', cancel, { once: true });
        try { transmit({ kind: 'request', id, method, args }); }
        catch (error) { finish(error); }
      });
    },
    receive(packet) {
      if (packet?.type === 'cloud') { void handle(packet.message ?? {}); return; }
      if (packet?.type !== 'cloudChunk') return;
      const { index, last, text } = packet;
      if (index === 0) partial = [];
      if (!partial || index !== partial.length || index >= maxChunks || typeof text !== 'string' || text.length > chunkSize) {
        partial = undefined;
        return;
      }
      partial.push(text);
      if (!last) return;
      const json = partial.join('');
      partial = undefined;
      try { void handle(JSON.parse(json)); } catch { /* A stale view can interrupt a message. */ }
    },
    reset() {
      partial = undefined;
      for (const finish of pending.values()) finish(new Error('同步界面已重载，请重试'));
      for (const job of running.values()) job.abort();
    },
  };
}
