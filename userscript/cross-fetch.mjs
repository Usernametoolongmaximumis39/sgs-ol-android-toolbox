const IMAGE_LIMIT = 12 * 1024 * 1024;
const JSON_LIMIT = 2 * 1024 * 1024;
const YJCM_ROOT = 'https://web.sanguosha.com/x/pc/';
const MOBILE_API = 'https://share.sanguosha.cn/api/skins/';
const MOBILE_MEDIA = 'https://sjwx-oss.sanguosha.cn';

const yjcmAsset = /^res\/assets\/runtime\/general\/(?:seat\/static|big\/static|maxBig|head)\/[A-Za-z0-9_-]+\.png$/;
const mobileApiPath = /^(?:list\?page=[1-9]\d{0,2}&type=[123]&limit=100|[1-9]\d{0,11}\/detail)$/;
const mobileMediaPath = /^\/skins\/[a-z]+\/[\w-]+\.(?:jpe?g|png|webp)$/i;

export function allowedCrossUrl(value) {
  let url;
  try { if (typeof value === 'string' && value.length <= 512) url = new URL(value); } catch { return null; }
  if (!url || url.username || url.password || url.hash) return null;
  if (url.origin === 'https://web.sanguosha.com' && url.pathname.startsWith('/x/pc/')) {
    const path = url.pathname.slice('/x/pc/'.length);
    if (!url.search && yjcmAsset.test(path)) return { url: url.href, kind: 'image', limit: IMAGE_LIMIT };
  }
  if (url.origin === 'https://share.sanguosha.cn' && url.href.startsWith(MOBILE_API)) {
    const path = url.href.slice(MOBILE_API.length);
    if (mobileApiPath.test(path)) return { url: url.href, kind: 'json', limit: JSON_LIMIT };
  }
  if (url.origin === MOBILE_MEDIA && !url.search && mobileMediaPath.test(url.pathname)) {
    return { url: url.href, kind: 'image', limit: IMAGE_LIMIT };
  }
  return null;
}

export function yjcmAssetUrl(kind, stem) {
  const directories = ['seat/static', 'big/static', 'maxBig'];
  if (!directories[kind] || !/^[A-Za-z0-9_-]+$/.test(String(stem))) return null;
  return YJCM_ROOT + 'res/assets/runtime/general/' + directories[kind] + '/' + stem + '.png';
}

export function mobileListUrl(type, page) {
  if (![1, 2, 3].includes(type) || !Number.isInteger(page) || page < 1 || page > 40) return null;
  return MOBILE_API + `list?page=${page}&type=${type}&limit=100`;
}

async function readBody(response, limit, label) {
  const declared = Number(response.headers.get('content-length'));
  if (declared > limit) throw new Error(`${label}超过大小限制`);
  if (!response.body?.getReader) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > limit) throw new Error(`${label}超过大小限制`);
    return buffer;
  }
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error(`${label}超过大小限制`);
      chunks.push(value);
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes.buffer;
}

export async function fetchCrossResource(win, value, { signal, timeout = 15000 } = {}) {
  const request = allowedCrossUrl(value);
  if (!request) throw new Error('外服皮肤资源地址不在允许范围内');
  const controller = new win.AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) throw new Error('外服皮肤下载已取消');
  signal?.addEventListener('abort', abort, { once: true });
  const timer = win.setTimeout(abort, timeout);
  try {
    const response = await win.fetch(request.url, {
      credentials: 'omit', redirect: 'error', signal: controller.signal, cache: 'force-cache',
    });
    if (!response.ok) throw new Error(`外服皮肤资源不可用（HTTP ${response.status}）`);
    const bytes = await readBody(response, request.limit, request.kind === 'json' ? '外服皮肤目录' : '外服皮肤图片');
    if (request.kind === 'json') {
      const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      if (!data || typeof data !== 'object') throw new Error('外服皮肤目录格式无效');
      return data;
    }
    const type = response.headers.get('content-type') || '';
    if (type && !/^image\/(?:png|jpeg|jpg|webp)/i.test(type) && type !== 'application/octet-stream') {
      throw new Error('外服皮肤地址未返回图片');
    }
    return bytes;
  } catch (error) {
    if (signal?.aborted) throw new Error('外服皮肤下载已取消');
    if (controller.signal.aborted) throw new Error('外服皮肤下载超时');
    if (error?.name === 'TypeError') throw new Error('无法读取外服皮肤资源，请检查网络');
    throw error;
  } finally {
    win.clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function decodeCrossImage(win, bytes, signal) {
  if (signal?.aborted) throw new Error('外服皮肤下载已取消');
  const blob = new win.Blob([bytes]);
  const url = win.URL.createObjectURL(blob);
  const image = new win.Image();
  try {
    image.src = url;
    if (typeof image.decode === 'function') await image.decode();
    else await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('外服皮肤图片无法解码'));
    });
    if (signal?.aborted) throw new Error('外服皮肤下载已取消');
    if (!(image.naturalWidth > 0 && image.naturalHeight > 0)) throw new Error('外服皮肤图片尺寸无效');
    if (Math.max(image.naturalWidth, image.naturalHeight) > 4096) throw new Error('外服皮肤图片尺寸超过上限');
    return image;
  } finally {
    win.URL.revokeObjectURL(url);
  }
}
