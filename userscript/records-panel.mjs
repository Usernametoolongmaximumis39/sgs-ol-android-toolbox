import { resultName, winSummary } from '@toolbox/src/plugins/appearances/battle.js';
import { groupedStatistics } from '@toolbox/src/plugins/appearances/groups.js';
import { MODES } from '@toolbox/src/plugins/appearances/model.js';
import { filterRecords } from '@toolbox/src/plugins/ledger/model.js';
import { BATTLE_LOOKUP_URL } from '@toolbox/src/shared/battle-contributions.js';
import { createIcon } from './ui/icons.mjs';

const count = value => Number.isFinite(value) ? value.toLocaleString('zh-CN') : '—';
const percent = value => Number.isFinite(value) ? (value * 100).toFixed(1) + '%' : '—';
const time = value => new Date(value).toLocaleString('zh-CN', { hour12: false });
const PAGE_SIZE = 20;
const assetIcons = new Map([['元宝', 'ingot'], ['传世玉玺', 'seal'], ['玉玺碎片', 'shard'], ['绘卷毛笔', 'brush'],
  ['秘钥', 'key'], ['密钥', 'key'], ['祈福灯', 'lamp'], ['如意结', 'knot']]);

function button(element, className, label, action) {
  const node = element('button', className, label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

export function mountRecords(window, element, pane, ledger, matches, resetScroll) {
  const { document } = window;
  const overview = element('div', 'records-overview');
  const ledgerSection = element('section', 'section-block record-section');
  const matchSection = element('section', 'section-block record-section');
  const ledgerHeading = element('div', 'record-heading');
  const matchHeading = element('div', 'record-heading');
  const ledgerLink = button(element, 'record-link', '查看明细 ›', () => show('ledger'));
  const matchLink = button(element, 'record-link', '查看详情 ›', () => show('matches'));
  ledgerHeading.append(element('h2', 'section-heading', '物品余额'), ledgerLink);
  matchHeading.append(element('h2', 'section-heading', '战绩概览'), matchLink);

  const assets = element('div', 'record-assets');
  const warnings = element('div', 'record-alerts');
  const ledgerState = element('p', 'record-note');
  ledgerState.setAttribute('role', 'status');
  warnings.setAttribute('role', 'status');
  ledgerSection.append(ledgerHeading, assets, warnings, ledgerState);

  const metrics = element('div', 'record-metrics');
  const rates = element('strong', 'record-value'), frames = element('strong', 'record-value');
  const wins = element('span', 'record-note'), latest = element('span', 'record-note');
  for (const [title, value, sub] of [['胜率', rates, wins], ['出框', frames, latest]]) {
    const card = element('div', 'record-metric');
    card.append(element('span', 'record-label', title), value, sub);
    metrics.append(card);
  }
  const matchState = element('p', 'record-note');
  matchState.setAttribute('role', 'status');
  const contributionActions = element('div', 'record-filters contribution-actions');
  contributionActions.hidden = true;
  const contributionSettings = button(element, 'record-link', '战绩贡献设置', () => matches?.openContribution?.());
  const lookup = matches?.openContributionLookup
    ? button(element, 'record-link', '查询个人战绩', () => matches.openContributionLookup())
    : element('a', 'record-link', '查询个人战绩');
  if (lookup.tagName === 'A') {
    lookup.href = BATTLE_LOOKUP_URL;
    lookup.target = '_blank';
    lookup.rel = 'noopener noreferrer';
  }
  contributionActions.append(contributionSettings, lookup);
  matchSection.append(matchHeading, metrics, contributionActions, matchState);
  overview.append(ledgerSection, matchSection);

  const detail = element('section', 'section-block record-section');
  // One row: back, title or view switch, search. The search field replaces the middle.
  const toolbar = element('div', 'record-toolbar');
  const back = button(element, 'icon-button', '', () => show(''));
  back.setAttribute('aria-label', '返回概览');
  back.append(createIcon(document, 'back'));
  const detailHeading = element('h2', 'section-heading', '账本明细');
  const search = element('input', 'record-input');
  search.type = 'search';
  const searchToggle = button(element, 'icon-button', '', () => {
    searching = !searching;
    if (!searching && search.value) { search.value = ''; page = 0; }
    render();
    if (searching) search.focus();
  });
  const searchIcon = createIcon(document, 'search'), closeIcon = createIcon(document, 'close');
  searchToggle.append(searchIcon, closeIcon);
  const modes = element('div', 'record-chips');
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', '对局模式');
  const filters = [['all', '全部'], ...Object.entries(MODES)].map(([id, name]) => {
    const ctrl = button(element, 'record-filter', name, () => { mode = id; page = 0; render(); });
    modes.append(ctrl);
    return [id, ctrl];
  });
  const matchTabs = element('div', 'segments');
  matchTabs.setAttribute('role', 'group');
  matchTabs.setAttribute('aria-label', '战绩内容');
  const historyTabs = [['games', '对局', '对局记录'], ['generals', '武将', '武将统计']].map(([id, name, label]) => {
    const ctrl = button(element, '', name, () => { matchTab = id; page = 0; render(); });
    ctrl.setAttribute('aria-label', label);
    matchTabs.append(ctrl);
    return [id, ctrl];
  });
  const summary = element('p', 'record-note');
  const list = element('div', 'record-list');
  const pagination = element('div', 'record-pagination');
  const previous = button(element, 'record-filter', '上一页', () => turn(-1));
  const next = button(element, 'record-filter', '下一页', () => turn(1));
  const pageLabel = element('span', 'record-note');
  pagination.append(previous, pageLabel, next);
  toolbar.append(back, detailHeading, matchTabs, search, searchToggle);
  detail.append(toolbar, modes, summary, list, pagination);
  detail.hidden = true;
  matchSection.hidden = true;
  pane.append(overview, detail);

  let kind = 'ledger', searching = false;
  let selection = '', mode = 'all', matchTab = 'games', page = 0, account = '', active = false, pending = false, disposed = false;
  let assetSignature;
  function turn(step) { page += step; render(); resetScroll(); }
  search.addEventListener('input', () => { page = 0; render(); });
  function reset(which) {
    selection = which;
    page = 0;
    search.value = '';
    searching = false;
    mode = 'all';
    matchTab = 'games';
    overview.hidden = Boolean(which);
    detail.hidden = !which;
  }
  function show(which) {
    reset(which);
    render();
    resetScroll();
    if (which) back.focus();
    else (kind === 'ledger' ? ledgerLink : matchLink).focus();
  }
  function queueRender() {
    if (!active || pending) return;
    pending = true;
    window.queueMicrotask(() => { pending = false; if (active && !disposed) render(); });
  }

  function printLedger(state) {
    const items = state?.who.id ? state.items : [];
    const signature = JSON.stringify(items.map(({ ID, name, count, icon }) => [ID, name, count, icon]));
    if (assetSignature !== signature) {
      assetSignature = signature;
      assets.replaceChildren(...items.map(row => {
        const tile = element('div', 'record-asset');
        const picture = element('span', 'record-picture');
        picture.append(createIcon(document, assetIcons.get(row.name) || 'records'));
        if (row.icon) {
          const img = element('img');
          img.alt = '';
          img.referrerPolicy = 'no-referrer';
          img.addEventListener('error', () => img.remove(), { once: true });
          img.src = row.icon;
          picture.append(img);
        }
        const name = element('span', 'record-label', row.name);
        const text = element('div');
        text.append(name, element('strong', 'record-value', count(row.count)));
        tile.append(picture, text);
        return tile;
      }));
    }
    const alerts = state?.alerts ?? [];
    warnings.replaceChildren(...alerts.map(text => element('p', 'record-warning', text)));
    ledgerState.textContent = !state ? '账本暂不可用' : !state.who.id ? '登录后显示物品余额' : state.error
      ? state.error.split('\n')[0] : state.items.some(row => row.count === null) ? '等待游戏同步物品余额' : alerts.length ? '' : '暂无物品预警';
    ledgerState.hidden = !ledgerState.textContent;
    ledgerLink.disabled = !state?.who.id;
  }

  function printMatches(state) {
    contributionActions.hidden = !matches?.contributionAvailable?.();
    contributionSettings.disabled = !state?.who.id;
    const { rate, wins: won, losses, draws } = winSummary(state?.matches ?? []);
    const frameCount = state?.records.length ?? 0;
    rates.textContent = percent(rate);
    frames.textContent = state?.who.id ? count(frameCount) + ' 局' : '—';
    wins.textContent = state?.matches.length ? `${won} 胜 ${losses} 负 ${draws} 平` : '暂无结算';
    latest.textContent = frameCount ? '已记录候选武将' : '暂无记录';
    matchState.textContent = !state ? '战绩暂不可用' : !state.who.id ? '登录后显示战绩' : state.error || '';
    matchState.hidden = !matchState.textContent;
    matchLink.disabled = !state?.who.id;
  }

  function goodsRow(row) {
    const entry = element('article', 'record-entry');
    const title = row.kind === 'prayer' ? `${row.prayer.name} × ${row.prayer.times} 次` : row.kind === 'notice' ? '记录说明' : '物品变动';
    const changes = [...row.items, ...(row.rewards || [])].map(item => `${item.name} ${item.delta > 0 ? '+' : '−'}${count(Math.abs(item.delta))}`);
    entry.append(element('strong', '', title), element('time', 'record-note', time(row.at)));
    if (changes.length) entry.append(element('p', '', changes.join(' · ')));
    if (row.note) entry.append(element('p', '', row.note));
    if (row.synced) entry.append(element('span', 'record-note', '云端记录'));
    return entry;
  }

  function games(state) {
    const frameMap = new Map(state.records.map(row => [row.id, row]));
    const filtered = row => mode === 'all' || String(row.mode) === mode;
    const name = id => state.names[id] || `#${id}`;
    const query = search.value.trim().toLowerCase();
    const matchesGeneral = id => !query || name(id).toLowerCase().includes(query) || String(id) === query.replace(/^#/, '');
    if (matchTab === 'generals') {
      return groupedStatistics(state.records.filter(filtered), state.matches.filter(filtered), state.names, { combineSides: true })
        .filter(row => matchesGeneral(row.id))
        .sort((a, b) => b.appear - a.appear || b.played - a.played || a.id - b.id)
        .map(row => ({ title: row.name, chip: MODES[row.mode], text: `胜率 ${percent(row.rate)} · 出框 ${row.appear} 次 · 出场 ${row.played} 次` }));
    }
    const battles = new Map(state.matches.map(row => [row.id, row]));
    const ids = new Set([...frameMap.keys(), ...battles.keys()]);
    return [...ids].map(id => [battles.get(id), frameMap.get(id)])
      .filter(([battle, frame]) => filtered(battle || frame) && (!query || [...(battle?.general ?? []), ...(frame?.general ?? [])].some(matchesGeneral)))
      .sort(([a, fa], [b, fb]) => (b?.endedAt ?? b?.time ?? fb.time) - (a?.endedAt ?? a?.time ?? fa.time))
      .map(([battle, frame]) => ({ title: `${MODES[(battle ?? frame).mode]} · ${battle ? resultName(battle.result) : '已记录出框'}`,
        chip: time(battle?.endedAt ?? battle?.time ?? frame.time),
        text: battle ? `出场 ${battle.general.map(name).join('、')}` : '', candidates: frame?.general.map(name).join('、') }));
  }

  function displayDetail(state) {
    const isLedger = selection === 'ledger';
    search.placeholder = isLedger ? '搜索物品名称或 ID' : '搜索武将名称或 ID';
    search.setAttribute('aria-label', search.placeholder);
    modes.hidden = isLedger;
    detailHeading.hidden = searching || !isLedger;
    matchTabs.hidden = searching || isLedger;
    search.hidden = !searching;
    searchToggle.setAttribute('aria-label', searching ? '关闭搜索' : '搜索');
    // SVG elements have no hidden property, only the attribute.
    searchIcon.toggleAttribute('hidden', searching);
    closeIcon.toggleAttribute('hidden', !searching);
    for (const [id, ctrl] of filters) ctrl.setAttribute('aria-pressed', String(mode === id));
    for (const [id, ctrl] of historyTabs) ctrl.setAttribute('aria-pressed', String(matchTab === id));
    const rows = !state?.who.id ? [] : isLedger
      ? filterRecords(state.records, { item: search.value.trim() }).sort((a, b) => b.at - a.at) : games(state);
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    page = Math.max(0, Math.min(page, pages - 1));
    summary.textContent = !state?.who.id ? '请登录游戏' : state.loading ? '正在读取记录…' : state.error || `${count(rows.length)} 条记录`;
    list.replaceChildren(...rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(row => {
      if (isLedger) return goodsRow(row);
      const entry = element('article', 'record-entry');
      entry.append(element('strong', '', row.title), element('span', 'record-note', row.chip));
      if (row.text) entry.append(element('p', '', row.text));
      if (row.candidates) entry.append(element('p', '', '出框 ' + row.candidates));
      return entry;
    }));
    if (!rows.length && !state?.loading) list.append(element('p', 'record-note', '没有符合条件的记录'));
    pagination.hidden = pages === 1;
    previous.disabled = page === 0;
    next.disabled = page + 1 === pages;
    pageLabel.textContent = `${page + 1} / ${pages}`;
  }

  function render() {
    const currentLedger = ledger?.summary(), currentMatches = matches?.view();
    const id = currentLedger?.who.id ?? currentMatches?.who.id ?? '';
    if (id !== account) { account = id; page = 0; search.value = ''; }
    if (!selection) {
      if (kind === 'ledger') printLedger(currentLedger);
      else printMatches(currentMatches);
    } else displayDetail(selection === 'ledger' ? ledger?.view() : currentMatches);
  }

  const offLedger = ledger?.subscribe(queueRender), offMatches = matches?.subscribe(queueRender);
  return {
    select(next) {
      if (kind === next) return;
      kind = next;
      ledgerSection.hidden = next !== 'ledger';
      matchSection.hidden = next !== 'matches';
      reset('');
      if (active) render();
    },
    back() {
      if (!selection) return false;
      show('');
      return true;
    },
    setActive(value) {
      if (active === value) return;
      active = value;
      if (value) render();
    },
    dispose() { disposed = true; offLedger?.(); offMatches?.(); },
  };
}
