import { rewardExclusions } from '@toolbox/src/plugins/daily-rewards/exclusions.js';
import { mountPokerCloud } from './poker-cloud/panel.mjs';
import { controls, revealOptions } from './runtime.mjs';
import { mountRecords } from './records-panel.mjs';
import { mountCloud } from './cloud-panel.mjs';
import { mountOrbPreview } from './orb-preview.mjs';
import { createIcon } from './ui/icons.mjs';
import { panelCss } from './ui/styles.mjs';

const ORB_STORAGE_KEY = 'sgsol-toolbox:remake-test:orb-pos-v1';
const DRAG_THRESHOLD_PX = 8;
const SWIPE_THRESHOLD_PX = 12;
const SWIPE_DISMISS_PX = 64;
const IDLE_DELAY_MS = 2600;
const PETAL_SIZE = 66;
const BLOOM_RADIUS = 98;

const CATEGORIES = [
  { id: 'battle', shortLabel: '牌局', title: '牌局与山河图', angleDeg: -120, icon: 'battle' },
  { id: 'purify', shortLabel: '净化', title: '大厅净化', angleDeg: -60, icon: 'purify' },
  { id: 'welfare', shortLabel: '福利', title: '福利与旧卡', angleDeg: 0, icon: 'welfare' },
  { id: 'sync', shortLabel: '云同步', title: '云同步', angleDeg: 60, icon: 'sync' },
  { id: 'records', shortLabel: '记录', title: '账本与战绩', angleDeg: 120, icon: 'records' },
  { id: 'appearance', shortLabel: '外观', title: '本地外观', angleDeg: 180, icon: 'appearance' },
];

const TAB_ORDER = ['battle', 'purify', 'welfare', 'appearance', 'records', 'sync'];

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function loadOrbPosition(window) {
  try {
    const saved = JSON.parse(window.localStorage.getItem(ORB_STORAGE_KEY));
    const side = saved?.side === 'left' || saved?.side === 'right' ? saved.side : 'right';
    const yRatio = typeof saved?.yRatio === 'number' && Number.isFinite(saved.yRatio)
      ? clamp(saved.yRatio, 0, 1)
      : 0.24;
    return { side, yRatio };
  } catch {
    return { side: 'right', yRatio: 0.24 };
  }
}

function saveOrbPosition(window, side, yRatio) {
  try {
    window.localStorage.setItem(ORB_STORAGE_KEY, JSON.stringify({
      side,
      yRatio: Number(clamp(yRatio, 0, 1).toFixed(4)),
    }));
  } catch {
    // Ignore storage quota / private mode failures for UI position preference.
  }
}

function stopGamePropagation(node) {
  for (const eventName of ['pointerdown', 'mousedown', 'touchstart', 'wheel']) {
    node.addEventListener(eventName, event => event.stopPropagation(), { passive: true });
  }
}

function createTileSwitch(element, key, label, settings, optionsMap, { master = false, className = '' } = {}) {
  const button = element('button', ['tile-switch', master ? 'tile-master' : '', className].filter(Boolean).join(' '));
  button.type = 'button';
  button.dataset.option = key;
  button.setAttribute('role', 'switch');
  const title = element('span', 'tile-title', label);
  const track = element('span', 'track');
  track.setAttribute('aria-hidden', 'true');
  button.append(title);
  let enabledLabel;
  if (master) {
    const masterState = element('span', 'reward-control-state');
    masterState.setAttribute('aria-hidden', 'true');
    enabledLabel = element('small');
    masterState.append(enabledLabel, track);
    button.append(masterState);
  } else {
    button.append(track);
  }
  button.setAttribute('aria-checked', String(settings.enabled(key)));
  button.addEventListener('click', () => settings.set(key, !settings.enabled(key)));
  optionsMap?.set(key, button);
  return { button, enabledLabel };
}

function mountRewards(element, section, master, enabledLabel, rewards) {
  const categories = element('div', 'reward-grid');
  categories.dataset.rewardExclusions = '';
  categories.setAttribute('role', 'group');
  categories.setAttribute('aria-label', '领取选项');
  const cards = [...rewardExclusions, ['mail', '邮件', true], ['autoFlip', '免费翻翻', true]]
    .map(([key, label, inverted = false]) => {
      const button = element('button', 'reward-card');
      const name = element('span', 'reward-name', label);
      const mark = element('span', 'reward-mark');
      button.type = 'button';
      button.dataset.rewardOption = key;
      button.setAttribute('aria-label', `不领取${label}`);
      button.addEventListener('click', () => rewards.setOption(key, !rewards.snapshot().config[key]));
      button.append(name, mark);
      categories.append(button);
      return { key, button, mark, inverted };
    });

  const codes = element('div', 'reward-codes');
  codes.dataset.rewardCodeOptions = '';
  const actions = element('div', 'reward-code-actions');
  const codeButtons = [
    ['codes', '领取', '领取兑换码', 'aria-checked'],
    ['shareCodes', '分享', '分享兑换码', 'aria-pressed'],
  ].map(([key, label, accessibleLabel, state]) => {
    const button = element('button', '', label);
    button.type = 'button';
    button.dataset.rewardOption = key;
    button.setAttribute('aria-label', accessibleLabel);
    if (state === 'aria-checked') button.setAttribute('role', 'switch');
    if (key === 'shareCodes') button.title = '只分享游戏确认兑换成功的兑换码。';
    button.addEventListener('click', () => rewards.setOption(key, !rewards.snapshot().config[key]));
    actions.append(button);
    return { key, button, state };
  });
  codes.append(element('span', '', '兑换码'), actions);
  const rewardStatus = element('p', 'reward-status');
  rewardStatus.setAttribute('role', 'status');
  section.append(categories, codes, rewardStatus);

  function render(state = rewards.snapshot()) {
    master.disabled = !state.accountReady;
    enabledLabel.textContent = state.config.automatic ? '已开启' : '已关闭';
    for (const { key, button, mark, inverted } of cards) {
      const skipped = inverted ? !state.config[key] : !!state.config[key];
      button.setAttribute('aria-pressed', String(skipped));
      button.disabled = !state.accountReady || !state.config.automatic;
      mark.textContent = skipped ? '跳过' : '领取';
    }
    for (const { key, button, state: attribute } of codeButtons) {
      button.setAttribute(attribute, String(state.accountReady && !!state.config[key]));
      button.disabled = !state.accountReady;
    }
    const message = !state.accountReady
      ? '进入大厅后可设置'
      : state.config.automatic || state.config.codes
        ? state.sourceError || state.status
        : '';
    rewardStatus.textContent = message;
    rewardStatus.hidden = !message;
  }
  render();
  return rewards.subscribe(render);
}

function mountLegacyCards(document, element, container, legacyCards, closePanel) {
  const section = element('section', 'section-block');
  const actions = element('div', 'legacy-actions');
  const reminders = element('div', 'tile-grid');
  const rows = legacyCards.snapshot().cards.map(card => {
    const action = element('button', 'action-tile');
    action.type = 'button';
    action.append(createIcon(document, 'cardVip'), element('span', '', card.name));
    action.addEventListener('click', () => legacyCards.select(card.type));

    const reminder = element('button', 'tile-switch native-reminder');
    reminder.type = 'button';
    reminder.setAttribute('role', 'switch');
    reminder.setAttribute('aria-label', `${card.name}到期提醒`);
    const text = element('span', 'tile-title');
    const track = element('span', 'track');
    track.setAttribute('aria-hidden', 'true');
    reminder.append(text, track);
    reminder.addEventListener('click', () => legacyCards.setReminder(card.type));

    actions.append(action);
    reminders.append(reminder);
    return { action, reminder, text };
  });
  const status = element('p', 'native-status');
  status.setAttribute('role', 'status');
  section.append(element('h2', 'section-heading', '旧周月卡'), actions, reminders, status);
  container.append(section);

  let wasConfirming = false;
  function render(state = legacyCards.snapshot()) {
    for (const [index, row] of rows.entries()) {
      const card = state.cards[index];
      row.action.disabled = !state.ready || state.busy;
      row.reminder.disabled = !state.ready;
      row.reminder.setAttribute('aria-checked', String(card.remind));
      const condition = card.active === true ? '有效' : card.active === false ? '到期/未开通' : '未知';
      row.text.textContent = `${card.name} · ${condition}`;
    }
    status.textContent = state.ready ? state.status : '进入大厅后可查询旧卡';
    status.hidden = !status.textContent;
    if (state.confirming && !wasConfirming) closePanel();
    wasConfirming = state.confirming;
  }
  render();
  return legacyCards.subscribe(render);
}

function mountAppearance(window, document, element, container, appearance, grade, closePanel, isVisible) {
  const section = element('section', 'section-block');
  const actions = element('div', 'appearance-grid');
  const buttons = [
    ['background', '背景', 'background', 'bg'],
    ['bubble', '泡泡', 'wardrobe', 'bubble'],
    ['cards', '卡面与卡背', 'wardrobe', 'cards'],
    ['primary', '主将皮肤', 'primary', 'primarySkin'],
    ['secondary', '副将皮肤', 'secondary', 'secondarySkin'],
    ['restore', '恢复游戏外观', 'hasChoices', 'restore'],
  ].map(([key, label, flag, iconName]) => {
    const className = key === 'restore' ? 'appearance-tile appearance-tile-restore' : 'appearance-tile';
    const button = element('button', className);
    button.type = 'button';
    button.append(createIcon(document, iconName), element('span', '', label));
    button.addEventListener('click', () => {
      if (key === 'restore') appearance.restore();
      else if (appearance.open(key)) closePanel();
      render();
    });
    actions.append(button);
    return { button, flag };
  });
  const status = element('p', 'native-status');
  status.setAttribute('role', 'status');
  const { button: dynamic } = createTileSwitch(element, 'unlockDynamic', '解锁动态皮肤', {
    enabled: () => appearance.snapshot().unlockDynamic,
    set: () => { appearance.toggleDynamic(); render(); },
  }, null, { className: 'appearance-dynamic' });
  dynamic.title = '让有原生动态资源的武将皮肤在本机播放动态';
  section.append(element('h2', 'section-heading', '本地原生外观'), actions, dynamic, grade, status);
  container.append(section);

  function render() {
    if (!isVisible()) return;
    const state = appearance.snapshot();
    for (const { button, flag } of buttons) button.disabled = !state[flag];
    dynamic.disabled = !state.dynamicReady;
    dynamic.setAttribute('aria-checked', String(state.unlockDynamic === true));
    const message = state.status || (state.wardrobe ? '武将皮肤在牌局中选择' : '');
    if (status.textContent !== message) status.textContent = message;
    status.hidden = !message;
  }
  section.addEventListener('focusin', render);
  const timer = window.setInterval(render, 300);
  return { render, dispose: () => window.clearInterval(timer) };
}

export function mountPanel(window, settings, { rewards, legacyCards, appearance, ledger, matches, cloud, channel, pokerCloud } = {}) {
  const { document } = window;
  const categories = channel ? [...CATEGORIES, { id: 'updates', shortLabel: '更新', title: '脚本更新', icon: 'sync' }] : CATEGORIES;
  const categoryMap = new Map(categories.map(item => [item.id, item]));
  const host = document.createElement('div');
  host.id = 'sgsol-toolbox-remake-test';
  const shadow = host.attachShadow({ mode: 'open' });

  const element = (tag, className, label) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (label) node.textContent = label;
    return node;
  };

  const root = element('div', 'ui-root');
  root.dataset.mode = 'collapsed';
  root.dataset.side = 'right';
  root.dataset.layout = 'landscape';

  const backdrop = element('div', 'backdrop');
  backdrop.setAttribute('aria-hidden', 'true');

  // Floating Orb & Sculpted 6-Petal Flower
  const orbRig = element('div', 'orb-rig');
  const orb = element('button', 'orb');
  orb.type = 'button';
  orb.setAttribute('aria-label', '工具箱测试');
  orb.setAttribute('aria-expanded', 'false');
  orb.setAttribute('aria-controls', 'remake-test-settings');

  const orbMainIcon = createIcon(document, 'orb', 'orb-icon orb-icon-main');
  const orbCloseIcon = createIcon(document, 'close', 'orb-icon orb-icon-close');
  const orbDot = element('span', 'orb-dot');
  orbDot.setAttribute('aria-hidden', 'true');
  orb.append(orbMainIcon, orbCloseIcon, orbDot);

  const petalRing = element('div', 'petal-ring');
  const petalHalo = element('div', 'petal-halo');
  petalHalo.setAttribute('aria-hidden', 'true');
  petalRing.append(petalHalo);

  const petalButtons = new Map();
  for (const [index, category] of CATEGORIES.entries()) {
    const petal = element('button', 'petal');
    petal.type = 'button';
    petal.dataset.category = category.id;
    petal.setAttribute('aria-label', category.title);
    petal.style.setProperty('--i', String(index));
    petal.style.setProperty('--petal-rot', `${category.angleDeg + 45}deg`);
    const angle = category.angleDeg * Math.PI / 180;
    petal.style.setProperty('--px', `${Math.round(Math.cos(angle) * BLOOM_RADIUS)}px`);
    petal.style.setProperty('--py', `${Math.round(Math.sin(angle) * BLOOM_RADIUS)}px`);
    const content = element('span', 'petal-content');
    content.append(
      createIcon(document, category.icon, 'petal-icon'),
      element('span', 'petal-label', category.shortLabel),
    );
    petal.append(content);
    petalButtons.set(category.id, { button: petal, category });
    petalRing.append(petal);
  }
  orbRig.append(petalRing, orb);
  orbRig.style.setProperty('--petal-size', `${PETAL_SIZE}px`);
  orbRig.style.setProperty('--bloom-r', `${BLOOM_RADIUS}px`);

  // Android Game-Assistant Edge Drawer / Portrait Bottom Sheet
  const drawer = element('section', 'drawer');
  drawer.id = 'remake-test-settings';
  drawer.setAttribute('role', 'dialog');
  drawer.setAttribute('aria-label', '工具箱设置');
  drawer.setAttribute('aria-hidden', 'true');
  drawer.inert = true;

  const thumbRail = element('nav', 'thumb-rail');
  thumbRail.setAttribute('aria-label', '分类导航');

  const tabStrip = element('div', 'tab-strip');
  tabStrip.setAttribute('role', 'tablist');
  tabStrip.setAttribute('aria-label', '功能分类');

  const backToPetalsBtn = element('button', 'rail-flower-btn');
  backToPetalsBtn.type = 'button';
  backToPetalsBtn.setAttribute('aria-label', '返回花环');
  backToPetalsBtn.append(createIcon(document, 'petals'), element('span', '', '花环'));
  thumbRail.append(tabStrip, backToPetalsBtn);

  const drawerMain = element('div', 'drawer-main');
  const portraitHandle = element('div', 'portrait-handle');
  portraitHandle.setAttribute('aria-hidden', 'true');

  const drawerHeader = element('header', 'drawer-header');
  const titleGroup = element('div', 'drawer-title-group');
  const titleText = element('h1', 'drawer-title');
  const headerPill = element('span', 'header-pill');
  titleGroup.append(titleText, headerPill);

  const closeCardBtn = element('button', 'close-btn');
  closeCardBtn.type = 'button';
  closeCardBtn.setAttribute('aria-label', '收起');
  closeCardBtn.append(createIcon(document, 'close'));
  drawerHeader.append(titleGroup, closeCardBtn);

  const cardBody = element('div', 'card-body');
  const status = element('p', 'status');
  status.hidden = true;
  status.setAttribute('role', 'status');
  cardBody.append(status);

  drawerMain.append(portraitHandle, drawerHeader, cardBody);
  drawer.append(thumbRail, drawerMain);

  const tabButtons = new Map();
  const panes = new Map();
  if (channel) tabStrip.style.setProperty('--tab-count', '7');
  for (const id of channel ? [...TAB_ORDER, 'updates'] : TAB_ORDER) {
    const category = categoryMap.get(id);
    const paneId = `remake-pane-${id}`;
    const tab = element('button', 'tab-btn');
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-label', category.title);
    tab.setAttribute('aria-selected', 'false');
    tab.setAttribute('aria-controls', paneId);
    tab.dataset.tab = id;
    tab.append(
      createIcon(document, category.icon, 'tab-btn-icon'),
      element('span', 'tab-btn-text', category.shortLabel),
    );
    tabStrip.append(tab);
    tabButtons.set(id, tab);

    const pane = element('div', 'pane');
    pane.id = paneId;
    pane.setAttribute('role', 'tabpanel');
    pane.dataset.pane = id;
    pane.hidden = true;
    cardBody.append(pane);
    panes.set(id, pane);
  }

  const options = new Map();
  const controlGroups = new Map(controls);

  // 1. 牌局与山河图
  const battlePane = panes.get('battle');
  let stopPokerCloud;
  const battleKeys = [];
  const revealGroup = element('div', 'reveal-options');
  const revealButtons = [];
  for (const [key, title, choices, fallback] of revealOptions) {
    const row = element('div', 'reveal-option');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', '明牌' + title);
    row.append(element('span', '', title));
    const segments = element('div', 'reveal-levels');
    for (const value of choices) {
      const button = element('button', '', key === 'revealOpacity' ? value + '%' : String(value));
      button.type = 'button';
      button.setAttribute('aria-label', key === 'revealOpacity' ? '不透明度 ' + value + '%' : '每行 ' + value + ' 张');
      button.addEventListener('click', () => settings.set(key, value));
      revealButtons.push({ button, key, value, fallback });
      segments.append(button);
    }
    row.append(segments);
    revealGroup.append(row);
  }
  function refreshReveals() {
    revealGroup.hidden = !settings.enabled('knownHands');
    for (const { button, key, value, fallback } of revealButtons)
      button.setAttribute('aria-pressed', String((settings.get?.(key) ?? fallback) === value));
  }
  refreshReveals();
  for (const groupName of ['牌局', '山河图']) {
    const rows = controlGroups.get(groupName) ?? [];
    if (!rows.length) continue;
    const section = element('section', 'section-block');
    section.append(element('h2', 'section-heading', groupName));
    const grid = element('div', 'tile-grid');
    for (const [key, label] of rows) {
      battleKeys.push(key);
      const { button } = createTileSwitch(element, key, label, settings, options);
      grid.append(button);
    }
    section.append(grid);
    if (groupName === '牌局') {
      revealGroup.prepend(element('h2', 'section-heading', '明牌显示'));
      section.append(revealGroup);
    }
    battlePane.append(section);
    if (pokerCloud && groupName === '牌局') stopPokerCloud = mountPokerCloud(element, battlePane, pokerCloud);
  }

  // 2. 大厅净化
  const purifyPane = panes.get('purify');
  const lobbyRows = controlGroups.get('大厅') ?? [];
  const purifyRows = lobbyRows.filter(([key]) => key !== 'autoClaim');
  if (channel && channel.supports4399Ball !== false) purifyRows.push(['hide4399Orb', '隐藏渠道悬浮球']);
  const purifyKeys = [];
  if (purifyRows.length) {
    const section = element('section', 'section-block');
    section.append(element('h2', 'section-heading', '屏蔽项'));
    const grid = element('div', 'tile-grid');
    for (const [key, label] of purifyRows) {
      purifyKeys.push(key);
      const { button } = createTileSwitch(element, key, label, settings, options);
      grid.append(button);
    }
    section.append(grid);
    purifyPane.append(section);
  }

  // 3. 福利与旧卡
  const welfarePane = panes.get('welfare');
  const autoClaimEntry = lobbyRows.find(([key]) => key === 'autoClaim');
  let stopRewards;
  if (autoClaimEntry) {
    const [key, label] = autoClaimEntry;
    const section = element('section', 'section-block');
    section.append(element('h2', 'section-heading', '每日福利'));
    const { button, enabledLabel } = createTileSwitch(element, key, label, settings, options, { master: true });
    section.append(button);
    if (rewards && enabledLabel) {
      stopRewards = mountRewards(element, section, button, enabledLabel, rewards);
    }
    welfarePane.append(section);
  }
  const stopLegacyCards = legacyCards && mountLegacyCards(document, element, welfarePane, legacyCards, () => setMode('collapsed'));

  // 4. 本地外观
  const appearancePane = panes.get('appearance');
  const [[gradeKey, gradeLabel]] = controlGroups.get('外观');
  const { button: grade } = createTileSwitch(element, gradeKey, gradeLabel, settings, options, { className: 'appearance-dynamic' });
  grade.title = '未达五阶的自用武将在对局中显示五阶特效，仅自己可见';
  let appearancePanel;
  let mode = 'collapsed';
  let activeCategory = 'battle';
  if (appearance) {
    appearancePanel = mountAppearance(
      window,
      document,
      element,
      appearancePane,
      appearance,
      grade,
      () => setMode('collapsed'),
      () => mode === 'panel' && activeCategory === 'appearance',
    );
  } else {
    const empty = element('div', 'empty-state');
    empty.append(
      element('p', 'empty-title', '本地原生外观'),
      element('p', 'empty-desc', '当前环境未挂载本地外观模块，进入完整大厅或牌局后即可使用。'),
    );
    appearancePane.append(empty, grade);
  }

  const recordsPane = panes.get('records');
  const previewSettings = element('section', 'section-block');
  const { button: previewSwitch } = createTileSwitch(element, 'orbPreview', '悬浮球预览', settings, options);
  previewSettings.append(previewSwitch);
  recordsPane.append(previewSettings);
  const recordsPanel = mountRecords(window, element, recordsPane, ledger, matches, () => { cardBody.scrollTop = 0; });
  const cloudPanel = mountCloud(window, element, panes.get('sync'), cloud, { ledger, matches });
  const preview = mountOrbPreview(window, element, orb, { ledger, matches, readSync: cloudPanel?.preview ?? (() => null) });
  if (channel) {
    const section = element('section', 'section-block');
    const actions = element('div', 'legacy-actions');
    for (const [label, action, icon] of [['导入工具箱脚本', channel.choose, 'sync'], ['清除手动更新', channel.reset, 'restore']]) {
      const button = element('button', 'action-tile');
      button.type = 'button';
      button.append(createIcon(document, icon), element('span', '', label));
      button.addEventListener('click', action);
      actions.append(button);
    }
    const source = element('p', 'native-status');
    source.setAttribute('role', 'status');
    section.append(actions, source);
    panes.get('updates').append(section);
    channel.showUpdateStatus = message => { source.textContent = message; };
  }

  function updatePreview() {
    preview.setActive(mode === 'collapsed' && !dragState?.moved && settings.enabled('orbPreview'));
  }

  function updateFeaturePanels() {
    recordsPanel.setActive(mode === 'panel' && activeCategory === 'records');
    cloudPanel?.setActive(mode === 'panel' && activeCategory === 'sync');
    channel?.viewChanged(mode, activeCategory);
  }

  // State & responsive layout geometry
  const savedPos = loadOrbPosition(window);
  let dockSide = savedPos.side;
  let yRatio = savedPos.yRatio;
  let idleTimer = 0;
  let dragState = null;
  let swipeState = null;
  let touchTap = false;
  let suppressNextOrbClick = false;
  let suppressNextDrawerClick = false;
  let hasVisitedPanel = false;
  let currentOrbX = 0;
  let currentOrbY = 0;

  function viewportSize() {
    const vv = window.visualViewport;
    // Some game pages scale down a wide layout viewport to fit a phone.
    // Keep the overlay's touch targets at phone size without changing the game.
    const scale = Math.min(vv?.scale || 1, 1);
    return {
      vw: Math.floor((vv?.width || window.innerWidth) * scale),
      vh: Math.floor((vv?.height || window.innerHeight) * scale),
      scale, left: vv?.offsetLeft || 0, top: vv?.offsetTop || 0,
    };
  }

  // Reads notch / gesture-bar insets so the orb never hides under a cutout.
  const safeProbe = element('div', 'safe-probe');
  safeProbe.setAttribute('aria-hidden', 'true');
  function safeInsets() {
    const style = safeProbe.isConnected ? window.getComputedStyle(safeProbe) : null;
    const read = prop => Math.max(0, Math.round(parseFloat(style?.[prop]) || 0));
    return { top: read('paddingTop'), right: read('paddingRight'), bottom: read('paddingBottom'), left: read('paddingLeft') };
  }

  function layoutMetrics(vw, vh) {
    const shortEdge = Math.min(vw, vh);
    const compact = shortEdge <= 500 || (window.matchMedia('(pointer: coarse)').matches && shortEdge <= 650);
    const isPortrait = vh > vw && (compact || vw < 560);
    const orbSize = compact ? 48 : 56;
    const edgePad = compact ? 2 : 12;
    const safe = safeInsets();
    const drawerW = compact
      ? Math.min(vw - safe.left - safe.right, Math.round(clamp(vw * 0.58, 328, 400)))
      : Math.round(Math.min(vw - 16, clamp(vw * 0.56, 388, 488)));
    const bounds = {
      minX: edgePad + safe.left,
      maxX: Math.max(edgePad + safe.left, vw - edgePad - safe.right - orbSize),
      minY: edgePad + safe.top,
      maxY: Math.max(edgePad + safe.top, vh - edgePad - safe.bottom - orbSize),
    };
    return { compact, isPortrait, orbSize, edgePad, drawerW, bounds, safe };
  }

  function computeDockCoords({ minX, maxX, minY, maxY }) {
    const x = dockSide === 'left' ? minX : maxX;
    const y = Math.round(minY + yRatio * (maxY - minY));
    return { x, y };
  }

  function setOrbCoords(x, y) {
    currentOrbX = x;
    currentOrbY = y;
    orbRig.style.setProperty('--x', `${x}px`);
    orbRig.style.setProperty('--y', `${y}px`);
  }

  function syncGeometry() {
    const { vw, vh, left, top, scale } = viewportSize();
    const metrics = layoutMetrics(vw, vh);
    const { compact, isPortrait, orbSize, edgePad, drawerW, safe } = metrics;

    root.style.width = `${vw}px`;
    root.style.setProperty('--visible-h', `${vh}px`);
    root.style.transform = `translate(${left}px, ${top}px) scale(${1 / scale})`;
    for (const [side, inset] of Object.entries(safe)) root.style.setProperty(`--safe-${side}`, `${inset}px`);
    if (root.dataset.compact !== String(compact)) {
      root.dataset.compact = String(compact);
      backToPetalsBtn.hidden = compact;
      if (compact) {
        thumbRail.append(closeCardBtn);
        cardBody.prepend(drawerHeader);
      } else {
        drawerHeader.append(closeCardBtn);
        drawerMain.insertBefore(drawerHeader, cardBody);
      }
      if (compact && mode === 'petals') {
        setMode('panel');
        return;
      }
    }
    root.dataset.side = dockSide;
    root.dataset.layout = isPortrait ? 'portrait' : 'landscape';
    root.style.setProperty('--orb-size', `${orbSize}px`);
    root.style.setProperty('--dock-gap', `${edgePad}px`);
    root.style.setProperty('--drawer-w', `${drawerW}px`);

    const dock = computeDockCoords(metrics.bounds);
    if (mode === 'petals') {
      const marginX = Math.min(vw / 2 - 4, BLOOM_RADIUS + PETAL_SIZE / 2 + edgePad);
      const marginY = Math.min(vh / 2 - 4, BLOOM_RADIUS * 0.87 + PETAL_SIZE / 2 + edgePad);
      const centerX = clamp(dock.x + orbSize / 2, marginX, vw - marginX);
      const centerY = clamp(dock.y + orbSize / 2, marginY, vh - marginY);
      setOrbCoords(Math.round(centerX - orbSize / 2), Math.round(centerY - orbSize / 2));
    } else if (!dragState?.moved) {
      setOrbCoords(dock.x, dock.y);
    }
  }

  function resetIdleTimer() {
    window.clearTimeout(idleTimer);
    orb.classList.remove('is-idle');
    if (mode === 'collapsed' && !dragState) {
      idleTimer = window.setTimeout(() => orb.classList.add('is-idle'), IDLE_DELAY_MS);
    }
  }

  function updateHeaderPill() {
    if (activeCategory === 'battle') {
      const on = battleKeys.filter(k => settings.enabled(k)).length;
      headerPill.textContent = `${on}/${battleKeys.length} 已开启`;
      headerPill.hidden = false;
    } else if (activeCategory === 'purify') {
      const on = purifyKeys.filter(k => settings.enabled(k)).length;
      headerPill.textContent = `${on}/${purifyKeys.length} 已开启`;
      headerPill.hidden = false;
    } else if (activeCategory === 'welfare') {
      headerPill.textContent = settings.enabled('autoClaim') ? '自动领取中' : '手动模式';
      headerPill.hidden = false;
    } else if (activeCategory === 'appearance') {
      headerPill.textContent = '本地生效';
      headerPill.hidden = false;
    } else {
      headerPill.hidden = true;
    }
  }

  function selectCategory(id, { focusPanel = false } = {}) {
    if (!categoryMap.has(id)) return;
    activeCategory = id;
    const category = categoryMap.get(id);
    titleText.textContent = category.title;
    updateHeaderPill();

    for (const [catId, tab] of tabButtons.entries()) {
      tab.setAttribute('aria-selected', String(catId === id));
    }
    for (const [catId, pane] of panes.entries()) {
      pane.hidden = catId !== id;
    }
    for (const [catId, { button }] of petalButtons.entries()) {
      button.classList.toggle('is-active', hasVisitedPanel && catId === id);
    }
    if (id === 'appearance') appearancePanel?.render();
    updateFeaturePanels();
    cardBody.scrollTop = 0;
    if (focusPanel) closeCardBtn.focus();
  }

  function setMode(nextMode, categoryId) {
    if (nextMode === 'panel') hasVisitedPanel = true;
    else if (nextMode === 'collapsed') hasVisitedPanel = false;

    if (categoryId) selectCategory(categoryId);
    else if (nextMode === 'petals' || nextMode === 'collapsed') {
      for (const [catId, { button }] of petalButtons.entries()) {
        button.classList.toggle('is-active', hasVisitedPanel && catId === activeCategory);
      }
    }

    mode = nextMode;
    root.dataset.mode = mode;
    updateFeaturePanels();
    updatePreview();

    const expanded = mode !== 'collapsed';
    orb.setAttribute('aria-expanded', String(expanded));
    orbRig.inert = mode === 'panel';

    const petalsHidden = mode !== 'petals';
    petalRing.setAttribute('aria-hidden', String(petalsHidden));
    petalRing.inert = petalsHidden;

    const cardHidden = mode !== 'panel';
    drawer.setAttribute('aria-hidden', String(cardHidden));
    drawer.inert = cardHidden;

    drawer.style.removeProperty('--swipe-x');
    drawer.style.removeProperty('--swipe-y');
    drawer.classList.remove('swiping');

    syncGeometry();
    if (mode === 'panel') {
      updateHeaderPill();
      if (activeCategory === 'appearance') appearancePanel?.render();
    }
    resetIdleTimer();
  }

  // Event wiring
  for (const [id, { button }] of petalButtons.entries()) {
    button.addEventListener('click', () => {
      selectCategory(id);
      setMode('panel');
    });
  }

  for (const [id, tab] of tabButtons.entries()) {
    tab.addEventListener('click', () => selectCategory(id));
  }

  backToPetalsBtn.addEventListener('click', () => setMode('petals'));
  closeCardBtn.addEventListener('click', () => setMode('collapsed'));
  backdrop.addEventListener('click', () => setMode('collapsed'));

  // Drag & tap handling on orb
  orb.addEventListener('pointerdown', event => {
    event.stopPropagation();
    if (!event.isPrimary) return;
    if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return;
    touchTap = false;
    dragState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: currentOrbX,
      originY: currentOrbY,
      moved: false,
    };
    resetIdleTimer();
    try {
      orb.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in tests may not map to an active pointerId.
    }
  });

  orb.addEventListener('pointermove', event => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const { vw, vh, scale } = viewportSize();
    const dx = (event.clientX - dragState.startX) * scale;
    const dy = (event.clientY - dragState.startY) * scale;
    if (!dragState.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      dragState.moved = true;
      updatePreview();
      if (mode !== 'collapsed') setMode('collapsed');
      orbRig.classList.add('dragging');
    }
    const { bounds } = layoutMetrics(vw, vh);
    const nextX = clamp(dragState.originX + dx, bounds.minX, bounds.maxX);
    const nextY = clamp(dragState.originY + dy, bounds.minY, bounds.maxY);
    setOrbCoords(Math.round(nextX), Math.round(nextY));
  });

  function finishOrbDrag(event) {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const wasMoved = dragState.moved;
    touchTap = event.pointerType === 'touch' && event.type === 'pointerup' && !wasMoved;
    dragState = null;
    try {
      if (orb.hasPointerCapture?.(event.pointerId)) orb.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore release errors.
    }
    updatePreview();
    if (!wasMoved) {
      resetIdleTimer();
      return;
    }
    suppressNextOrbClick = true;
    window.setTimeout(() => { suppressNextOrbClick = false; }, 0);
    orbRig.classList.remove('dragging');

    const { vw, vh } = viewportSize();
    const { orbSize, bounds } = layoutMetrics(vw, vh);
    const centerX = currentOrbX + orbSize / 2;
    dockSide = centerX < vw / 2 ? 'left' : 'right';
    const { minY, maxY } = bounds;
    yRatio = maxY > minY ? clamp((currentOrbY - minY) / (maxY - minY), 0, 1) : 0.24;
    saveOrbPosition(window, dockSide, yRatio);
    syncGeometry();
    resetIdleTimer();
  }

  orb.addEventListener('pointerup', finishOrbDrag);
  orb.addEventListener('pointercancel', finishOrbDrag);

  function toggleOrb() {
    if (mode !== 'collapsed') setMode('collapsed');
    else setMode(root.dataset.compact === 'true' ? 'panel' : 'petals');
  }

  // Android can suppress the compatibility click following a drag. Finish an
  // actual touch tap here and cancel its synthetic mouse click to open once.
  orb.addEventListener('touchend', event => {
    event.preventDefault();
    if (touchTap && event.touches.length === 0) toggleOrb();
    touchTap = false;
  }, { passive: false });

  orb.addEventListener('click', () => {
    if (suppressNextOrbClick) {
      suppressNextOrbClick = false;
      return;
    }
    toggleOrb();
  });

  // Swipe-to-dismiss on drawer
  drawer.addEventListener('pointerdown', event => {
    event.stopPropagation();
    if (mode !== 'panel') return;
    if (event.target.closest?.('.tab-strip') && tabStrip.scrollWidth > tabStrip.clientWidth) return;
    if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return;
    const layout = root.dataset.layout;
    const inHeaderOrHandle = Boolean(event.target.closest?.('.drawer-header, .portrait-handle'));
    if (layout === 'portrait' && !inHeaderOrHandle && cardBody.scrollTop > 2) return;
    swipeState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      layout,
      side: dockSide,
      swiping: false,
      offset: 0,
    };
  });

  drawer.addEventListener('pointermove', event => {
    if (!swipeState || event.pointerId !== swipeState.pointerId) return;
    const { scale } = viewportSize();
    const dx = (event.clientX - swipeState.startX) * scale;
    const dy = (event.clientY - swipeState.startY) * scale;
    if (!swipeState.swiping) {
      if (swipeState.layout === 'landscape') {
        const towardEdge = swipeState.side === 'right' ? dx : -dx;
        if (towardEdge < SWIPE_THRESHOLD_PX || Math.abs(dx) < Math.abs(dy) * 1.35) return;
      } else {
        if (dy < SWIPE_THRESHOLD_PX || dy < Math.abs(dx) * 1.35) return;
      }
      swipeState.swiping = true;
      drawer.classList.add('swiping');
      try {
        drawer.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture issues on synthetic pointers.
      }
    }
    if (swipeState.layout === 'landscape') {
      const clampedX = swipeState.side === 'right' ? Math.max(0, dx) : Math.min(0, dx);
      swipeState.offset = Math.abs(clampedX);
      drawer.style.setProperty('--swipe-x', `${Math.round(clampedX)}px`);
    } else {
      const clampedY = Math.max(0, dy);
      swipeState.offset = clampedY;
      drawer.style.setProperty('--swipe-y', `${Math.round(clampedY)}px`);
    }
  });

  function finishDrawerSwipe(event) {
    if (!swipeState || event.pointerId !== swipeState.pointerId) return;
    const currentSwipe = swipeState;
    swipeState = null;
    try {
      if (drawer.hasPointerCapture?.(event.pointerId)) drawer.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore release issues.
    }
    if (!currentSwipe.swiping) return;
    suppressNextDrawerClick = true;
    window.setTimeout(() => { suppressNextDrawerClick = false; }, 0);
    drawer.classList.remove('swiping');
    drawer.style.removeProperty('--swipe-x');
    drawer.style.removeProperty('--swipe-y');
    if (currentSwipe.offset >= SWIPE_DISMISS_PX) {
      setMode('collapsed');
    }
  }

  drawer.addEventListener('pointerup', finishDrawerSwipe);
  drawer.addEventListener('pointercancel', finishDrawerSwipe);
  drawer.addEventListener('click', event => {
    if (!suppressNextDrawerClick) return;
    suppressNextDrawerClick = false;
    event.stopPropagation();
    event.preventDefault();
  }, true);

  shadow.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || mode === 'collapsed') return;
    event.stopPropagation();
    setMode('collapsed');
    orb.focus();
  });

  stopGamePropagation(orbRig);
  stopGamePropagation(drawer);
  stopGamePropagation(backdrop);

  const onViewportResize = () => syncGeometry();
  window.addEventListener('resize', onViewportResize);
  window.visualViewport?.addEventListener('resize', onViewportResize);
  window.visualViewport?.addEventListener('scroll', onViewportResize);

  const stopListening = settings.listen((key, enabled) => {
    options.get(key)?.setAttribute('aria-checked', String(enabled));
    if (key === 'knownHands' || key === 'revealColumns' || key === 'revealOpacity') refreshReveals();
    updateHeaderPill();
    if (key === 'orbPreview') updatePreview();
  });

  selectCategory('battle');
  setMode('collapsed');

  root.append(safeProbe, backdrop, orbRig, drawer);
  shadow.append(element('style', '', panelCss), root);
  document.body.append(host);
  syncGeometry();

  return {
    open: () => setMode('panel'),
    close: () => setMode('collapsed'),
    status(message) {
      status.textContent = message;
      status.hidden = !message;
      orb.classList.toggle('has-status', Boolean(message));
    },
    dispose() {
      window.clearTimeout(idleTimer);
      window.removeEventListener('resize', onViewportResize);
      window.visualViewport?.removeEventListener('resize', onViewportResize);
      window.visualViewport?.removeEventListener('scroll', onViewportResize);
      stopListening();
      stopPokerCloud?.();
      stopRewards?.();
      stopLegacyCards?.();
      appearancePanel?.dispose();
      recordsPanel.dispose();
      cloudPanel?.dispose();
      preview.dispose();
      host.remove();
    },
  };
}
