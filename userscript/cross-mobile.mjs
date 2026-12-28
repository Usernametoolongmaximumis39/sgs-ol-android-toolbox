import { allowedCrossUrl, mobileListUrl } from './cross-fetch.mjs';

const normalize = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();

function mediaUrl(value) {
  const allowed = allowedCrossUrl(value);
  return allowed?.kind === 'image' && allowed.url.startsWith('https://sjwx-oss.sanguosha.cn/') ? allowed.url : null;
}

export function readMobileRows(pages) {
  const entries = [];
  const seen = new Set();
  for (const row of pages.flat()) {
    const id = Number(row?.id);
    const name = typeof row?.name === 'string' ? row.name.trim() : '';
    const general = typeof row?.general === 'string' ? row.general.trim() : '';
    const art = mediaUrl(row?.inner_banner);
    if (!Number.isSafeInteger(id) || id <= 0 || !name || !general || !art || seen.has(id)) continue;
    seen.add(id);
    entries.push({
      source: 'mobile', id, name, general, art,
      head: mediaUrl(row.banner_img_thumb) || art,
      search: normalize([general, name, id].join(' ')),
    });
  }
  if (!entries.length) throw new Error('移动版皮肤目录没有可用条目');
  const byGeneral = new Map();
  for (const entry of entries) {
    if (!byGeneral.has(entry.general)) byGeneral.set(entry.general, []);
    byGeneral.get(entry.general).push(entry);
  }
  return { source: 'mobile', entries, byGeneral };
}

export function findMobileSkin(index, id, general) {
  return index?.entries.find(entry => entry.id === id && (!general || entry.general === general
    || normalize(entry.general).replace(/^界/, '') === normalize(general).replace(/^界/, '')));
}

export function searchMobileSkins(index, query, { general } = {}) {
  const phrase = normalize(query);
  const pool = general
    ? index.entries.filter(entry => namesMatch(entry.general, general))
    : index.entries;
  if (!phrase) return pool.slice(0, 80);
  return pool.filter(entry => phrase.split(/\s+/).every(word => entry.search.includes(word))).slice(0, 80);
}

function namesMatch(left, right) {
  const a = normalize(left), b = normalize(right);
  if (!a || !b) return false;
  return a === b || a.replace(/^界/, '') === b.replace(/^界/, '');
}

export function mobilePortraitUrls(entry) {
  return [entry?.art, entry?.head].filter(Boolean);
}

export async function loadMobileCatalogue(win, fetchJson, signal) {
  const pages = [];
  for (const type of [1, 2, 3]) {
    const firstUrl = mobileListUrl(type, 1);
    const first = await fetchJson(win, firstUrl, { signal });
    const lists = first?.data?.lists;
    if (first?.code !== 0 || !Array.isArray(lists?.data) || !Number.isSafeInteger(lists.last_page) || lists.last_page > 40) {
      throw new Error('移动版皮肤目录格式无效');
    }
    const rows = [...lists.data];
    for (let page = 2; page <= lists.last_page; page++) {
      const next = await fetchJson(win, mobileListUrl(type, page), { signal });
      if (next?.code !== 0 || !Array.isArray(next?.data?.lists?.data)) throw new Error('移动版皮肤目录格式无效');
      rows.push(...next.data.lists.data);
    }
    pages.push(rows);
  }
  return readMobileRows(pages);
}
