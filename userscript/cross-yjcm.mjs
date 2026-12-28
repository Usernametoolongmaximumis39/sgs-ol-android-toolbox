import { yjcmAssetUrl } from './cross-fetch.mjs';

const directories = ['seat/static', 'big/static', 'maxBig'];
const component = /^[A-Za-z0-9_-]+$/;
const normalize = value => String(value || '').normalize('NFKC').trim().toLowerCase();
const fullName = general => [...(general.NamePrefix ?? []), general.GeneralName].filter(Boolean).join('');

function listedPaths(source) {
  const listed = new Set(Object.keys(source?.versions ?? {}));
  for (const row of source?.resources?.resources ?? []) if (row?.url) listed.add('res/' + row.url);
  for (const [path, entries] of Object.entries(source?.textures ?? {})) {
    listed.add('res/' + path);
    for (const entry of entries ?? []) if (entry?.url) listed.add('res/' + entry.url);
  }
  return listed;
}

function assetsFor(skin, listed) {
  const stems = [skin.Resource, skin.BigResource].filter(value => component.test(String(value ?? '')));
  const assets = [];
  for (const stem of stems) {
    for (let kind = 0; kind < directories.length; kind++) {
      const path = 'res/assets/runtime/general/' + directories[kind] + '/' + stem + '.png';
      if (listed.size && !listed.has(path)) continue;
      if (!assets.some(([type, name]) => type === kind && name === String(stem))) assets.push([kind, String(stem)]);
    }
  }
  return assets;
}

export function buildYjcmStaticIndex(source) {
  const skins = source?.GeneralSkinInfoConfig?.SkinConf;
  const generals = source?.GameGeneralConfig?.GeneralConf;
  if (!Array.isArray(skins) || !Array.isArray(generals) || !skins.length || !generals.length) {
    throw new Error('一将成名配置未生成可用的皮肤索引');
  }
  const listed = listedPaths(source);
  const generalById = new Map(generals.map(row => [row.GeneralID, row]));
  const entries = [];
  const byGeneral = new Map();
  for (const skin of skins) {
    const id = Number(skin?.SkinID);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const assets = assetsFor(skin, listed);
    if (!assets.length) continue;
    const name = String(skin.ItemName ?? '').split('*', 1)[0].trim();
    if (!name || name.includes('体验')) continue;
    const owners = [...new Set(skin.RelationGeneralID ?? [])].map(generalId => generalById.get(generalId)).filter(Boolean);
    for (const owner of owners) {
      const general = fullName(owner);
      if (!general || general.includes('体验')) continue;
      const entry = {
        source: 'yjcm', id, name, general, alias: owner.GeneralName === general ? '' : owner.GeneralName,
        assets, search: normalize([general, owner.GeneralName, name, id].join(' ')),
      };
      entries.push(entry);
      if (!byGeneral.has(general)) byGeneral.set(general, []);
      byGeneral.get(general).push(entry);
    }
  }
  if (!entries.length) throw new Error('一将成名配置未生成可用的皮肤索引');
  return { source: 'yjcm', version: source.version ?? '', entries, byGeneral };
}

export function findYjcmSkin(index, id, general) {
  return index?.entries.find(entry => entry.id === id && (!general || namesMatch(entry.general, general) || namesMatch(entry.alias, general)));
}

export function namesMatch(left, right) {
  const a = normalize(left), b = normalize(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const strip = value => value.replace(/^界/, '');
  return strip(a) === strip(b);
}

export function searchYjcmSkins(index, query, { general } = {}) {
  const phrase = normalize(query);
  const pool = general
    ? index.entries.filter(entry => namesMatch(entry.general, general) || namesMatch(entry.alias, general))
    : index.entries;
  if (!phrase) return pool.slice(0, 80);
  return pool.filter(entry => phrase.split(/\s+/).every(word => entry.search.includes(word))).slice(0, 80);
}

export function yjcmPortraitUrls(entry) {
  return (entry?.assets ?? []).map(([kind, stem]) => yjcmAssetUrl(kind, stem)).filter(Boolean);
}

export function compactYjcmIndex(index) {
  return {
    version: index.version,
    entries: index.entries.map(({ id, name, general, alias, assets }) => ({ id, name, general, alias, assets })),
  };
}

export function restoreYjcmIndex(saved) {
  if (!saved || !Array.isArray(saved.entries) || !saved.entries.length) return null;
  const entries = saved.entries.filter(entry => Number.isSafeInteger(entry?.id) && entry.id > 0
    && typeof entry.name === 'string' && typeof entry.general === 'string' && Array.isArray(entry.assets));
  if (!entries.length) return null;
  const byGeneral = new Map();
  for (const entry of entries) {
    entry.source = 'yjcm';
    entry.search = normalize([entry.general, entry.alias, entry.name, entry.id].join(' '));
    if (!byGeneral.has(entry.general)) byGeneral.set(entry.general, []);
    byGeneral.get(entry.general).push(entry);
  }
  return { source: 'yjcm', version: saved.version ?? '', entries, byGeneral };
}
