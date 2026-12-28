import { decodeCrossImage, fetchCrossResource } from './cross-fetch.mjs';
import { buildYjcmStaticIndex, compactYjcmIndex, findYjcmSkin, restoreYjcmIndex, searchYjcmSkins, yjcmPortraitUrls } from './cross-yjcm.mjs';
import { findMobileSkin, loadMobileCatalogue, mobilePortraitUrls, searchMobileSkins } from './cross-mobile.mjs';
import { canPaintPortrait, createSeatPortrait } from './cross-portrait.mjs';

const CACHE_DB = 'sgsol-toolbox-cross-skins-v1';
const CACHE_STORE = 'catalogues';
const freshness = 15 * 60 * 1000;
const generalName = general => String(general?.CardName || general?.Name || general?.GeneralName || general?.generalName || '').trim();

function openCache(win) {
  if (!win.indexedDB) return Promise.resolve(null);
  return new Promise(resolve => {
    const request = win.indexedDB.open(CACHE_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(CACHE_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

async function cacheGet(win, key) {
  const db = await openCache(win);
  if (!db) return null;
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(CACHE_STORE, 'readonly');
      const request = tx.objectStore(CACHE_STORE).get(key);
      request.onsuccess = () => resolve(request.result ?? null);
      request.onerror = () => reject(request.error);
    });
  } catch { return null; }
  finally { db.close(); }
}

async function cachePut(win, key, value) {
  const db = await openCache(win);
  if (!db) return;
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(CACHE_STORE, 'readwrite');
      tx.objectStore(CACHE_STORE).put(value, key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch { /* Cache is optional. */ }
  finally { db.close(); }
}

async function loadPortrait(win, urls, signal) {
  const failures = [];
  for (const url of urls) {
    try {
      const bytes = await fetchCrossResource(win, url, { signal, timeout: 20000 });
      return await decodeCrossImage(win, bytes, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      failures.push(error.message);
    }
  }
  throw new Error(failures[0] || '这款皮肤的图片暂时无法加载');
}

export function installCrossSkins(runtime, game, current, save) {
  const win = runtime.window;
  const catalogues = { yjcm: null, mobile: null };
  const pending = { yjcm: null, mobile: null };
  const portraits = new Map();
  const applying = new Set();
  let status = '';
  let picker = null;

  async function loadCatalogue(source) {
    if (catalogues[source] && Date.now() - catalogues[source].savedAt < freshness) return catalogues[source].index;
    if (pending[source]) return pending[source];
    pending[source] = (async () => {
      if (source === 'mobile') {
        const cached = await cacheGet(win, 'mobile');
        if (cached?.index?.entries?.length && Date.now() - cached.savedAt < freshness) {
          catalogues.mobile = cached;
          return cached.index;
        }
        const index = await loadMobileCatalogue(win, fetchCrossResource, runtime.scope.signal);
        catalogues.mobile = { savedAt: Date.now(), index };
        void cachePut(win, 'mobile', catalogues.mobile);
        return index;
      }
      const saved = await cacheGet(win, 'yjcm');
      const cached = restoreYjcmIndex(saved?.index);
      const savedAt = saved?.savedAt;
      if (cached && Date.now() - savedAt < freshness) {
        catalogues.yjcm = { savedAt, index: cached };
        return cached;
      }
      const data = await game.loadConfigData('yjcm-skins', { signal: runtime.scope.signal, knownVersion: cached?.version });
      const index = data?.unchanged && cached ? cached : buildYjcmStaticIndex(data);
      catalogues.yjcm = { savedAt: Date.now(), index };
      void cachePut(win, 'yjcm', { savedAt: catalogues.yjcm.savedAt, index: compactYjcmIndex(index) });
      return index;
    })().finally(() => { pending[source] = null; });
    return pending[source];
  }

  function seatSlot(slot) {
    const seat = runtime.game.SelfSeat;
    if (!seat) return null;
    if (slot === 'secondary') return seat.General2 && seat.General2Id > 0
      ? { general: seat.General2, id: seat.General2Id, deputy: true } : null;
    return seat.General && seat.GeneralId > 0 ? { general: seat.General, id: seat.GeneralId, deputy: false } : null;
  }

  function disposeSlot(id) {
    const currentPortrait = portraits.get(id);
    if (!currentPortrait) return;
    portraits.delete(id);
    currentPortrait.dispose();
  }

  async function applyChoice(slot, choice) {
    const target = seatSlot(slot);
    if (!target) throw new Error('进入牌局并选将后可更换外服皮肤');
    const index = await loadCatalogue(choice.source);
    const entry = choice.source === 'mobile' ? findMobileSkin(index, choice.id, choice.general)
      : findYjcmSkin(index, choice.id, choice.general);
    if (!entry) throw new Error('这款外服皮肤已不在目录中');
    const urls = choice.source === 'mobile' ? mobilePortraitUrls(entry) : yjcmPortraitUrls(entry);
    const image = await loadPortrait(win, urls, runtime.scope.signal);
    const ui = runtime.scene()?.SelfSeatUi;
    const avatar = target.deputy ? ui?.seatAvatarFu : ui?.SeatAvatar ?? ui?.seatAvatar;
    const laya = win.Laya;
    if (!canPaintPortrait(laya, avatar)) throw new Error('当前座位不支持外服立绘');
    disposeSlot(target.id);
    const portrait = createSeatPortrait(laya, avatar, image);
    portraits.set(target.id, { portrait, key: `${choice.source}:${choice.id}`, dispose: () => portrait.dispose() });
    const skins = { ...current()?.skins };
    delete skins[target.id];
    const crossSkins = { ...current()?.crossSkins, [target.id]: {
      source: choice.source, id: choice.id, name: entry.name, general: entry.general,
    } };
    save({ skins: Object.keys(skins).length ? skins : undefined, crossSkins }, `已在本机使用${choice.source === 'mobile' ? '移动版' : '一将成名'}皮肤`);
    status = '';
  }

  function refresh() {
    const choices = current()?.crossSkins;
    const ui = runtime.scene()?.SelfSeatUi;
    const seat = runtime.game.SelfSeat;
    if (!choices || !ui || !seat || runtime.game.IsViewerOrReplay?.() !== false) {
      for (const id of [...portraits.keys()]) disposeSlot(id);
      return;
    }
    for (const [id, record] of portraits) {
      if (!choices[id] || `${choices[id].source}:${choices[id].id}` !== record.key) disposeSlot(id);
    }
    for (const deputy of [false, true]) {
      const id = deputy ? seat.General2Id : seat.GeneralId;
      const choice = choices[id];
      if (!choice) { disposeSlot(id); continue; }
      const record = portraits.get(id);
      if (record) { record.portrait.refresh(); continue; }
      if (applying.has(id)) continue;
      applying.add(id);
      void applyChoice(deputy ? 'secondary' : 'primary', choice).catch(error => {
        status = error?.message || '外服皮肤应用失败';
      }).finally(() => applying.delete(id));
    }
  }

  runtime.cleanup(() => {
    for (const id of [...portraits.keys()]) disposeSlot(id);
    catalogues.yjcm = catalogues.mobile = null;
  });

  return {
    snapshot() {
      const choices = current();
      const primary = seatSlot('primary'), secondary = seatSlot('secondary');
      return {
        ready: !!choices,
        primary: !!primary,
        secondary: !!secondary,
        picker,
        status,
        primaryName: generalName(primary?.general),
        secondaryName: generalName(secondary?.general),
        selected: choices?.crossSkins ?? {},
      };
    },
    async open(source, slot = 'primary') {
      picker = { source, slot, query: '', loading: true, error: '', rows: [] };
      try {
        const target = seatSlot(slot);
        if (!target) throw new Error(slot === 'secondary' ? '有副将时可用' : '牌局选将后可用');
        const index = await loadCatalogue(source);
        const name = generalName(target.general);
        picker = { source, slot, query: name, loading: false, error: '',
          rows: source === 'mobile' ? searchMobileSkins(index, name, { general: name }) : searchYjcmSkins(index, name, { general: name }) };
        if (!picker.rows.length) picker.rows = source === 'mobile' ? searchMobileSkins(index, name) : searchYjcmSkins(index, name);
        status = '';
        return picker;
      } catch (error) {
        picker = { source, slot, query: '', loading: false, error: error?.message || '外服皮肤目录读取失败', rows: [] };
        status = picker.error;
        return picker;
      }
    },
    async search(query) {
      if (!picker) return null;
      picker = { ...picker, query, loading: true, error: '' };
      try {
        const index = await loadCatalogue(picker.source);
        const target = seatSlot(picker.slot);
        const name = generalName(target?.general);
        const rows = picker.source === 'mobile'
          ? searchMobileSkins(index, query || name, query ? {} : { general: name })
          : searchYjcmSkins(index, query || name, query ? {} : { general: name });
        picker = { ...picker, loading: false, rows };
        return picker;
      } catch (error) {
        picker = { ...picker, loading: false, error: error?.message || '搜索失败', rows: [] };
        return picker;
      }
    },
    close() { picker = null; },
    async choose(entry) {
      if (!picker || !entry) return false;
      try {
        await applyChoice(picker.slot, entry);
        picker = null;
        return true;
      } catch (error) {
        status = error?.message || '外服皮肤应用失败';
        if (picker) picker = { ...picker, error: status };
        return false;
      }
    },
    clear(slot) {
      const target = seatSlot(slot);
      if (!target || !current()?.crossSkins?.[target.id]) return;
      disposeSlot(target.id);
      const crossSkins = { ...current().crossSkins };
      delete crossSkins[target.id];
      save({ crossSkins: Object.keys(crossSkins).length ? crossSkins : undefined }, '已恢复该武将的原皮肤');
    },
    refresh,
  };
}
