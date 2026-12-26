import { winSummary } from '@toolbox/src/plugins/appearances/battle.js';
import { createPreviewNumberFormat } from './preview-number.mjs';

const rotationMs = 4000;
export const previewCycleMs = rotationMs * 3;
const number = createPreviewNumberFormat();
const compact = createPreviewNumberFormat(true);
const shortCount = count => Math.abs(count) < 10000 ? String(count) : compact.format(count);

export function mountOrbPreview(window, element, orb, { ledger, matches, readSync, face = orb }) {
  const { document } = window;
  const preview = element('span', 'orb-preview');
  const label = element('span', 'orb-preview-label');
  const value = element('strong', 'orb-preview-value');
  preview.hidden = true;
  preview.setAttribute('aria-hidden', 'true');
  preview.append(label, value);
  face.append(preview);

  let active = false, timer, key, owner, nextAt = 0;
  let previousMatches, matchEntry;

  function entries() {
    const sync = readSync();
    const assets = ledger?.preview?.() ?? ledger?.summary();
    const games = matches?.view();
    const account = sync?.account ?? (assets?.who.id || games?.who.id);
    if (owner !== account) { owner = account; key = undefined; }
    if (!account) return [];
    const items = [];
    if (assets?.who.id === account) {
      const yuanbao = assets.items.find(item => item.name === '元宝' && Number.isFinite(item.count));
      if (yuanbao) items.push({ key: 'ledger', label: '元宝', text: shortCount(yuanbao.count), full: number.format(yuanbao.count) });
    }
    if (games?.who.id === account && (games.summary?.played || games.matches.length)) {
      const source = games.summary ?? games.matches;
      if (previousMatches !== source) {
        previousMatches = source;
        const { played, rate } = games.summary ?? winSummary(games.matches);
        matchEntry = rate === null
          ? { label: '对局', text: shortCount(played), full: `${number.format(played)} 局` }
          : { label: '胜率', text: `${Number((rate * 100).toFixed(1))}%` };
      }
      items.push({ key: 'matches', ...matchEntry });
    }
    if (sync?.text) items.push({ key: 'sync', label: '云同步', text: sync.text });
    return items;
  }

  function update() {
    const items = active && !document.hidden ? entries() : [];
    preview.hidden = !items.length;
    orb.classList.toggle('has-preview', Boolean(items.length));
    if (!items.length) {
      orb.removeAttribute('aria-description');
      key = undefined;
      return;
    }
    const now = Date.now();
    let index = items.findIndex(item => item.key === key);
    if (index < 0) index = 0;
    else if (items.length > 1 && now >= nextAt && !orb.matches(':focus-visible')) index = (index + 1) % items.length;
    const entry = items[index];
    if (entry.key !== key || items.length === 1) nextAt = now + rotationMs;
    if (label.textContent !== entry.label) label.textContent = entry.label;
    key = entry.key;
    if (value.textContent !== entry.text) value.textContent = entry.text;
    orb.setAttribute('aria-description', `${entry.label} ${entry.full ?? entry.text}`);
  }

  document.addEventListener('visibilitychange', update);
  return {
    setActive(next) {
      if (active === next) return;
      active = next;
      window.clearInterval(timer);
      key = undefined;
      update();
      if (active) timer = window.setInterval(update, 1000);
    },
    dispose() {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    },
  };
}
