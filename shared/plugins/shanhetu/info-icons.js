const glyph = paths => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><g fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="#30291e" stroke-width="3.8">${paths}</g><g stroke="#e6c783" stroke-width="1.8">${paths}</g></g></svg>`);
const icon = (label, data) => Object.freeze({ label, data });
const cards = glyph('<path d="M4 8v12h10M8 4h12v12H8z"/>');
const shield = glyph('<path d="M5 6l7-3 7 3v6c0 4-3 7-7 9-4-2-7-5-7-9z"/>');
const icons = Object.freeze({
  stat_hp: icon('体力', glyph('<path d="M12 20S3 15 3 9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c0 6-9 11-9 11z"/>')),
  stat_card: icon('手牌', cards),
  stat_draw: icon('摸牌', glyph('<path d="M4 8H3v12h13v-4M8 4h12v11H8zM14 2v8m-3-3 3 3 3-3"/>')),
  stat_sha: icon('出杀次数', glyph('<path d="m5 20 4-4m-3-3 5 5M9 14l9-11 3 0 0 3-10 10M12 12l6-6"/>')),
  stat_armor: icon('护甲', shield),
  equipment: icon('防具', shield),
  warning: icon('注意', glyph('<path d="M12 3 2 21h20L12 3zM12 9v5m0 3v.2"/>')),
  rogue_money_icon: icon('铜钱', glyph('<circle cx="12" cy="12" r="8"/><path d="M10 10h4v4h-4z"/>')),
  rogue_event_zhanfa0: icon('战法', glyph('<path d="M5 20V4m0 1h13l-3 5 3 5H5"/>')),
  rogue_event_skill0: icon('技能', glyph('<path d="m13 3-7 11h6l-1 7 7-11h-6z"/>')),
  rogue_event_card0: icon('手牌', cards),
  rogue_event_equip0: icon('装备', shield),
});

/** Shared by HTML and Laya; no downloads or native-loader cache traversal. */
export function infoIcon(name) {
  if (typeof name !== 'string') return null;
  const key = name.replace(/^(rogue_event_(?:zhanfa|skill|card|equip))[12]$/, (_, prefix) => prefix + '0');
  return Object.hasOwn(icons, key) ? icons[key] : null;
}
