import { MICROCLIENT } from './distribution.js';

const HASH = /^[a-f0-9]{64}$/;

export function validateHashedResource(value, label = '卡图') {
  if (value?.fallbackUrls !== undefined && (!Array.isArray(value.fallbackUrls) || value.fallbackUrls.length > 3)) throw new Error(label + '备用地址最多 3 个');
  const urls = [value?.url, ...(value?.fallbackUrls || [])].map(address => {
    const url = new URL(address);
    const loopback = url.protocol === 'http:' && url.hostname === '127.0.0.1';
    if ((!loopback && url.protocol !== 'https:') || url.username || url.password || url.hash || !HASH.test(value?.sha256)) throw new Error(label + '资源须为 HTTPS 或本机 127.0.0.1 地址并声明 SHA-256');
    return url.href;
  });
  if (new Set(urls).size !== urls.length) throw new Error(label + '备用地址不能重复');
  return Object.freeze({ url: urls[0], sha256: value.sha256, fallbackUrls: Object.freeze(urls.slice(1)) });
}

async function verifiedBytesAt(win, spec, signal, limit, label) {
  const response = await win.fetch(spec.url, { credentials: 'omit', redirect: 'error', signal });
  if (!response.ok || response.url && response.url !== spec.url) throw new Error(`${label}下载失败或重定向：${spec.url}（HTTP ${response.status}）`);
  if (Number(response.headers.get('content-length')) > limit) throw new Error(label + '资源超过大小限制');
  const reader = response.body.getReader(), chunks = []; let length = 0;
  try {
    while (true) { const { value, done } = await reader.read(); if (done) break; length += value.length; if (length > limit) throw new Error(label + '资源超过大小限制'); chunks.push(value); }
  } finally { await reader.cancel(); }
  const bytes = new Uint8Array(length); let at = 0; for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  if (!await matchesDigest(win, bytes, spec.sha256)) throw new Error(label + '资源 SHA-256 不匹配：' + spec.url);
  return bytes;
}
async function matchesDigest(win, bytes, expected) {
  const hash = [...new Uint8Array(await win.crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('');
  return hash === expected;
}
export async function verifiedBytes(win, spec, signal, limit, timeoutMs, label = '卡图') {
  if (MICROCLIENT && typeof win.__SGS_TOOLBOX_CONTENT_CACHE__ === 'function') {
    try {
      const cached = await win.__SGS_TOOLBOX_CONTENT_CACHE__(spec.sha256, limit, signal);
      if (cached instanceof win.ArrayBuffer && cached.byteLength > 0 && cached.byteLength <= limit &&
          await matchesDigest(win, cached, spec.sha256) && !signal.aborted) return new Uint8Array(cached);
    } catch (_) {}
  }
  const failures = [];
  for (const url of [spec.url, ...(spec.fallbackUrls || [])]) {
    if (signal.aborted) throw signal.reason || new Error(label + '加载已取消');
    const controller = new AbortController();
    const cancelled = () => signal.reason ?? new Error(label + '加载已取消');
    let interruption;
    const cancel = () => { interruption = cancelled(); controller.abort(interruption); };
    signal.addEventListener('abort', cancel, { once: true });
    let timer;
    const interrupted = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(interruption), { once: true });
      timer = setTimeout(() => {
        interruption = new Error(label + '下载超时：' + url);
        controller.abort(interruption);
      }, timeoutMs);
    });
    try { return await Promise.race([verifiedBytesAt(win, { ...spec, url }, controller.signal, limit, label), interrupted]); }
    catch (error) { if (signal.aborted) throw cancelled(); failures.push(`${url}：${error?.message ?? String(error)}`); }
    finally { clearTimeout(timer); signal.removeEventListener('abort', cancel); }
  }
  throw new Error(failures.join('\n'));
}
