import { mountPokerCloud } from './poker-cloud/panel.mjs';
import { controls } from './runtime.mjs';
import { mountRecords } from './records-panel.mjs';
import { mountCloud } from './cloud-panel.mjs';
import { mountOrbPreview, previewCycleMs } from './orb-preview.mjs';
import { mountDock } from './ui/dock.mjs';
import { createSegments, createTileSwitch, mountAppearance, mountLegacyCards, mountReveals, mountRewards } from './ui/features.mjs';
import { clamp, dockTop, keyboardInset, mergeInsets, orbBounds, orbPoint, sheetWidth, snapOrb } from './ui/geometry.mjs';
import { createIcon } from './ui/icons.mjs';
import { MAX_PINS, normalizePins, togglePin, transition, viewCategory } from './ui/shell-state.mjs';
import { panelCss } from './ui/styles.mjs';

const ORB_STORAGE_KEY = 'sgsol-toolbox:remake-test:orb-pos-v1';
const PIN_STORAGE_KEY = 'sgsol-toolbox:dock-pins-v1';
const DRAG_THRESHOLD_PX = 8;
const HOLD_MS = 480;
const SWIPE_THRESHOLD_PX = 12;
const SWIPE_DISMISS_PX = 64;
const IDLE_DELAY_MS = 4000;
const DOCK_TIMEOUT_MS = 4000;

const PAGES = [
  { id: 'battle', label: '对局', title: '对局辅助', icon: 'battle', tabs: [['display', '显示'], ['heroes', '武将·山河']] },
  { id: 'poker', label: '斗地主', title: '三国斗地主', icon: 'cards' },
  { id: 'lobby', label: '大厅', title: '大厅与福利', icon: 'lobby' },
  { id: 'appearance', label: '外观', title: '本地外观', icon: 'appearance' },
  { id: 'mine', label: '我的', title: '我的记录与设置', icon: 'user',
    tabs: [['ledger', '账本'], ['matches', '战绩'], ['sync', '云同步'], ['settings', '设置']] },
];
// Anything else in the 牌局 group lands under 武将, so new switches stay reachable.
const DISPLAY_KEYS = ['knownHands', 'cardSources', 'handGroups', 'deckHistory', 'skillCounts', 'handSort', 'countdown',
  'blockBattleEffects', 'blockSkinEffects', 'blockHitEffects'];
const POKER_KEYS = ['pokerRecorder'];

function readJson(window, key) {
  try { return JSON.parse(window.localStorage.getItem(key)); } catch { return null; }
}

function writeJson(window, key, value) {
  // Private mode or a full quota only costs the saved preference.
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* keep the in-memory value */ }
}

function loadOrbPosition(window) {
  const saved = readJson(window, ORB_STORAGE_KEY);
  return {
    side: saved?.side === 'left' ? 'left' : 'right',
    yRatio: Number.isFinite(saved?.yRatio) ? clamp(saved.yRatio, 0, 1) : 0.24,
  };
}

function stopGamePropagation(node) {
  for (const eventName of ['pointerdown', 'mousedown', 'touchstart', 'wheel']) {
    node.addEventListener(eventName, event => event.stopPropagation(), { passive: true });
  }
}

export function mountPanel(window, settings, { rewards, legacyCards, appearance, ledger, matches, cloud, channel, pokerCloud } = {}) {
  const { document } = window;
  const host = document.createElement('div');
  host.id = 'sgsol-toolbox-remake-test';
  const shadow = host.attachShadow({ mode: 'open' });

  const element = (tag, className, label) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (label) node.textContent = label;
    return node;
  };

  // Shell state. Declared first because feature modules may call back while mounting.
  const { side, yRatio: savedRatio } = loadOrbPosition(window);
  let mode = 'collapsed', activePage = 'battle';
  let dockSide = side, yRatio = savedRatio;
  let currentOrbX = 0, currentOrbY = 0, geometry, viewportFrame;
  let nativeInsets, nativeKeyboard = 0;
  let idleTimer, dockTimer, holdTimer;
  let dragState = null, swipeState = null;
  let touchTap = false, suppressNextOrbClick = false, suppressNextDrawerClick = false;
  const activeTabs = new Map(PAGES.filter(page => page.tabs).map(page => [page.id, page.tabs[0][0]]));
  const currentCategory = () => viewCategory(activePage, activeTabs.get(activePage));
  const isShown = (page, ...tabs) => mode === 'panel' && activePage === page && (!tabs.length || tabs.includes(activeTabs.get(page)));

  const root = element('div', 'ui-root');
  const backdrop = element('div', 'backdrop');
  backdrop.setAttribute('aria-hidden', 'true');

  // Edge handle. The button keeps its full touch size; only the inner face shrinks.
  const orbRig = element('div', 'orb-rig');
  const orb = element('button', 'orb');
  orb.type = 'button';
  orb.setAttribute('aria-label', '工具箱，长按打开全部设置');
  orb.setAttribute('aria-expanded', 'false');
  const orbFace = element('span', 'orb-face');
  const orbDot = element('span', 'orb-dot');
  orbDot.setAttribute('aria-hidden', 'true');
  orbFace.append(createIcon(document, 'orb', 'orb-icon'), orbDot);
  orb.append(orbFace);
  orbRig.append(orb);

  // Side sheet
  const drawer = element('section', 'drawer');
  drawer.id = 'remake-test-settings';
  drawer.setAttribute('role', 'dialog');
  const rail = element('nav', 'thumb-rail');
  rail.setAttribute('aria-label', '分类导航');
  const tabStrip = element('div', 'tab-strip');
  tabStrip.setAttribute('role', 'tablist');
  tabStrip.setAttribute('aria-label', '功能分类');
  tabStrip.setAttribute('aria-orientation', 'vertical');
  const closeButton = element('button', 'close-btn');
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', '收起');
  closeButton.append(createIcon(document, 'close'));
  rail.append(tabStrip, closeButton);

  const drawerMain = element('div', 'drawer-main');
  const cardBody = element('div', 'card-body');
  const status = element('p', 'status');
  status.hidden = true;
  status.setAttribute('role', 'status');
  cardBody.append(status);
  drawerMain.append(cardBody);
  drawer.append(rail, drawerMain);

  const tabButtons = new Map();
  const panes = new Map();
  const subPanes = new Map();
  for (const page of PAGES) {
    const paneId = `remake-pane-${page.id}`;
    const tab = element('button', 'tab-btn');
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', paneId);
    tab.dataset.tab = page.id;
    tab.append(createIcon(document, page.icon), element('span', '', page.label));
    tab.addEventListener('click', () => selectPage(page.id));
    tabStrip.append(tab);
    tabButtons.set(page.id, tab);

    const pane = element('div', 'pane');
    pane.id = paneId;
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('aria-label', page.title);
    pane.dataset.pane = page.id;
    pane.hidden = true;
    if (page.tabs) {
      const segments = createSegments(element, page.title, page.tabs, tab => selectPage(page.id, tab));
      segments.node.classList.add('page-tabs');
      pane.append(segments.node);
      const nodes = new Map(page.tabs.map(([id]) => {
        const node = element('div', 'sub-pane');
        node.dataset.subPane = id;
        pane.append(node);
        return [id, node];
      }));
      subPanes.set(page.id, { segments, nodes });
    }
    cardBody.append(pane);
    panes.set(page.id, pane);
  }
  const subPane = (page, tab) => subPanes.get(page).nodes.get(tab);

  const switches = new Map();
  const register = (key, button) => switches.set(key, button);
  const controlGroups = new Map(controls);
  const battleRows = controlGroups.get('牌局') ?? [];
  const shanheRows = controlGroups.get('山河图') ?? [];
  const lobbyRows = controlGroups.get('大厅') ?? [];

  function switchSection(title, rows) {
    const section = element('section', 'section-block');
    if (title) section.append(element('h2', 'section-heading', title));
    const grid = element('div', 'tile-grid');
    for (const [key, label] of rows) grid.append(createTileSwitch(element, key, label, settings, register).button);
    section.append(grid);
    return section;
  }

  // 对局
  const displaySection = switchSection('', battleRows.filter(([key]) => DISPLAY_KEYS.includes(key)));
  subPane('battle', 'display').append(displaySection);
  const refreshReveals = mountReveals(element, displaySection, settings);
  subPane('battle', 'heroes').append(
    switchSection('武将辅助', battleRows.filter(([key]) => !DISPLAY_KEYS.includes(key) && !POKER_KEYS.includes(key))),
    switchSection('山河图', shanheRows),
  );

  // 斗地主
  const recorderSection = switchSection('牌桌工具', battleRows.filter(([key]) => POKER_KEYS.includes(key)));
  let stopPokerCloud;
  if (pokerCloud) stopPokerCloud = mountPokerCloud(element, panes.get('poker'), pokerCloud, recorderSection);
  else panes.get('poker').append(recorderSection);

  // 大厅
  const lobbyPane = panes.get('lobby');
  const purifyRows = lobbyRows.filter(([key]) => key !== 'autoClaim');
  if (channel && channel.supports4399Ball !== false) purifyRows.push(['hide4399Orb', '隐藏渠道悬浮球']);
  lobbyPane.append(switchSection('大厅净化', purifyRows));
  const autoClaim = lobbyRows.find(([key]) => key === 'autoClaim');
  let activateRewards;
  if (autoClaim) {
    const section = element('section', 'section-block');
    const { button, detail } = createTileSwitch(element, ...autoClaim, settings, register);
    section.append(element('h2', 'section-heading', '每日福利'), button);
    if (rewards) activateRewards = mountRewards(element, section, button, detail, rewards);
    lobbyPane.append(section);
  }
  const legacyPanel = legacyCards && mountLegacyCards(document, element, lobbyPane, legacyCards, () => setMode('collapsed'));

  // 外观
  const appearancePane = panes.get('appearance');
  const [[gradeKey, gradeLabel]] = controlGroups.get('外观');
  const { button: grade } = createTileSwitch(element, gradeKey, gradeLabel, settings, register);
  grade.title = '未达五阶的自用武将在对局中显示五阶特效，仅自己可见';
  let appearancePanel;
  if (appearance) {
    appearancePanel = mountAppearance(window, document, element, appearancePane, appearance, grade,
      () => setMode('collapsed'), () => isShown('appearance'));
  } else {
    appearancePane.append(element('p', 'native-status', '本地外观未就绪，进入大厅或牌局后可用。'), grade);
  }

  // 我的
  const recordsPane = element('div', 'sub-pane');
  panes.get('mine').insertBefore(recordsPane, subPane('mine', 'sync'));
  const recordsPanel = mountRecords(window, element, recordsPane, ledger, matches, () => { cardBody.scrollTop = 0; });
  const cloudPanel = mountCloud(window, element, subPane('mine', 'sync'), cloud, { ledger, matches,
    onCamera: active => { root.dataset.camera = String(active); } });

  const settingsPane = subPane('mine', 'settings');
  const pinnable = new Map([...battleRows, ...shanheRows]);
  const pinSection = element('section', 'section-block');
  const pinHeading = element('h2', 'section-heading');
  const pinGrid = element('div', 'pin-grid');
  let pins = normalizePins(readJson(window, PIN_STORAGE_KEY), [...pinnable.keys()]);
  const pinButtons = [...pinnable].map(([key, label]) => {
    const button = element('button', 'record-filter', label);
    button.type = 'button';
    button.addEventListener('click', () => {
      pins = togglePin(pins, key);
      writeJson(window, PIN_STORAGE_KEY, pins);
      renderPins();
    });
    pinGrid.append(button);
    return [key, button];
  });
  pinSection.append(pinHeading, pinGrid);
  settingsPane.append(pinSection, switchSection('悬浮入口', [['orbPreview', '悬浮球预览']]));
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
    section.append(element('h2', 'section-heading', '脚本更新'), actions, source);
    settingsPane.append(section);
    channel.showUpdateStatus = message => { source.textContent = message; };
  }

  const preview = mountOrbPreview(window, element, orb, { ledger, matches, face: orbFace, readSync: cloudPanel.preview });
  const dock = mountDock(element, settings, { names: pinnable, pokerCloud, resized: placeDock,
    openPanel: () => setMode(transition(mode, 'all')) });

  function renderPins() {
    pinHeading.textContent = `快捷浮窗 ${pins.length}/${MAX_PINS}`;
    for (const [key, button] of pinButtons) {
      const pinned = pins.includes(key);
      button.setAttribute('aria-pressed', String(pinned));
      button.disabled = !pinned && pins.length >= MAX_PINS;
    }
    dock.setPins(pins);
  }

  function setLive(active) { orb.classList.toggle('is-live', active === true); }
  const stopDock = pokerCloud?.subscribe(state => { dock.render(); setLive(state?.automatic); });

  function updatePreview() {
    preview.setActive(mode === 'collapsed' && !dragState?.moved && !orb.classList.contains('is-idle') && settings.enabled('orbPreview'));
  }

  function updateFeaturePanels() {
    activateRewards?.(isShown('lobby'));
    legacyPanel?.setActive(isShown('lobby'));
    appearancePanel?.setActive(isShown('appearance'));
    recordsPanel.setActive(isShown('mine', 'ledger', 'matches'));
    cloudPanel.setActive(isShown('mine', 'sync'));
    channel?.viewChanged(mode, currentCategory());
  }

  function viewportSize() {
    const vv = window.visualViewport;
    // Some game pages scale down a wide layout viewport to fit a phone.
    // Keep the overlay's touch targets at phone size without changing the game.
    const scale = Math.min(vv?.scale || 1, 1);
    const height = vv?.height || window.innerHeight, top = vv?.offsetTop || 0;
    return {
      vw: Math.floor((vv?.width || window.innerWidth) * scale),
      vh: Math.floor(height * scale),
      scale, left: vv?.offsetLeft || 0, top, visualBottom: top + height,
    };
  }

  // CSS insets are the fallback when the native side reports nothing.
  const safeProbe = element('div', 'safe-probe');
  safeProbe.setAttribute('aria-hidden', 'true');
  function cssInsets() {
    const style = safeProbe.isConnected ? window.getComputedStyle(safeProbe) : null;
    const read = prop => parseFloat(style?.[prop]) || 0;
    return { top: read('paddingTop'), right: read('paddingRight'), bottom: read('paddingBottom'), left: read('paddingLeft') };
  }

  function setOrbCoords(x, y) {
    currentOrbX = x;
    currentOrbY = y;
    orbRig.style.setProperty('--x', `${x}px`);
    orbRig.style.setProperty('--y', `${y}px`);
  }

  function placeDock() {
    if (mode !== 'dock' || !geometry) return;
    dock.root.style.setProperty('--dock-y', `${dockTop({
      orbY: currentOrbY, dockHeight: dock.root.offsetHeight, vh: geometry.vh, safe: geometry.safe })}px`);
    channel?.layoutChanged?.();
  }

  function syncGeometry() {
    const { vw, vh, left, top, scale, visualBottom } = viewportSize();
    const safe = mergeInsets(cssInsets(), nativeInsets);
    const keyboard = keyboardInset({ overlap: nativeKeyboard, layoutHeight: window.innerHeight, visualBottom, vh });
    geometry = { vw, vh, scale, safe, bounds: orbBounds({ vw, vh, safe }) };
    root.style.width = `${vw}px`;
    root.style.transform = `translate(${left}px, ${top}px) scale(${1 / scale})`;
    root.style.setProperty('--visible-h', `${vh}px`);
    root.style.setProperty('--keyboard', `${keyboard}px`);
    root.style.setProperty('--sheet-w', `${sheetWidth({ vw, safe, side: dockSide })}px`);
    for (const [name, inset] of Object.entries(safe)) root.style.setProperty(`--safe-${name}`, `${inset}px`);
    root.dataset.side = dockSide;
    root.dataset.keyboard = String(keyboard > 0 || window.innerHeight - visualBottom > 80);
    if (!dragState?.moved) {
      const { x, y } = orbPoint(geometry.bounds, dockSide, yRatio);
      setOrbCoords(x, y);
    }
    placeDock();
  }

  // Keep the whole form, including its submit button, above the keyboard when it fits.
  function revealFocused() {
    const field = shadow.activeElement;
    if (mode !== 'panel' || root.dataset.keyboard !== 'true' || !field?.matches('input, textarea')) return;
    const form = field.closest('form');
    const target = form && form.offsetHeight <= cardBody.clientHeight ? form : field;
    target.scrollIntoView({ block: 'nearest' });
  }

  function tuck() {
    window.clearTimeout(idleTimer);
    orb.classList.add('is-idle');
    updatePreview();
  }

  function resetIdleTimer() {
    window.clearTimeout(idleTimer);
    orb.classList.remove('is-idle');
    if (mode === 'collapsed' && !dragState) idleTimer = window.setTimeout(tuck, settings.enabled('orbPreview') ? previewCycleMs : IDLE_DELAY_MS);
  }

  function pauseDockTimer() { window.clearTimeout(dockTimer); }
  function resetDockTimer() {
    pauseDockTimer();
    if (mode === 'dock') dockTimer = window.setTimeout(() => dispatch('timeout'), DOCK_TIMEOUT_MS);
  }

  function selectPage(id, tab) {
    const changedPage = activePage !== id;
    activePage = id;
    if (tab) activeTabs.set(id, tab);
    const page = PAGES.find(item => item.id === id);
    const current = activeTabs.get(id);
    drawer.setAttribute('aria-label', page.title);
    for (const [pageId, button] of tabButtons) button.setAttribute('aria-selected', String(pageId === id));
    for (const [pageId, pane] of panes) pane.hidden = pageId !== id;
    if (page.tabs) {
      const { segments, nodes } = subPanes.get(id);
      segments.select(current);
      for (const [tabId, node] of nodes) node.hidden = tabId !== current;
    }
    if (id === 'mine') {
      const isRecords = current === 'ledger' || current === 'matches';
      recordsPane.hidden = !isRecords;
      if (isRecords) recordsPanel.select(current);
    }
    updateFeaturePanels();
    if (changedPage || tab) cardBody.scrollTop = 0;
  }

  function setMode(next) {
    if (mode === 'panel' && next !== 'panel') shadow.activeElement?.blur();
    mode = next;
    root.dataset.mode = mode;
    dock.root.hidden = mode !== 'dock';
    if (mode === 'dock') dock.render();
    updateFeaturePanels();
    orb.setAttribute('aria-expanded', String(mode !== 'collapsed'));
    drawer.setAttribute('aria-hidden', String(mode !== 'panel'));
    drawer.style.removeProperty('--swipe-x');
    drawer.classList.remove('swiping');
    syncGeometry();
    resetIdleTimer();
    resetDockTimer();
    updatePreview();
  }

  function dispatch(event) {
    const next = transition(mode, event);
    if (next === mode) return false;
    setMode(next);
    return true;
  }

  function dismissOutside() {
    if (mode !== 'dock') return;
    dispatch('outside');
    // The player is back in the game, so get out of the way at once.
    tuck();
  }

  // One level at a time: inner step, then sheet or dock.
  function back() {
    if (isShown('mine', 'sync') && cloudPanel.back()) return true;
    if (isShown('mine', 'ledger', 'matches') && recordsPanel.back()) return true;
    return dispatch('back');
  }

  closeButton.addEventListener('click', () => dispatch('close'));
  backdrop.addEventListener('click', () => dispatch('outside'));
  for (const eventName of ['pointerdown', 'keydown']) dock.root.addEventListener(eventName, pauseDockTimer);
  for (const eventName of ['pointerup', 'pointercancel', 'keyup']) dock.root.addEventListener(eventName, resetDockTimer);

  // In the WebView, touches outside the dock never arrive here. The native side reports them.
  const onPagePointer = event => { if (!event.composedPath().includes(dock.root)) dismissOutside(); };
  window.addEventListener('pointerdown', onPagePointer, true);

  // Tap, hold and drag on the handle
  orb.addEventListener('pointerdown', event => {
    event.stopPropagation();
    if (!event.isPrimary || event.pointerType === 'mouse' && event.button !== 0) return;
    touchTap = false;
    suppressNextOrbClick = false;
    dragState = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      originX: currentOrbX, originY: currentOrbY, moved: false };
    resetIdleTimer();
    updatePreview();
    window.clearTimeout(holdTimer);
    holdTimer = window.setTimeout(() => {
      if (!dragState || dragState.moved) return;
      dragState = null;
      suppressNextOrbClick = true;
      dispatch('hold');
    }, HOLD_MS);
    try {
      orb.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in tests may not map to an active pointerId.
    }
  });

  orb.addEventListener('pointermove', event => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const { scale, bounds } = geometry;
    const dx = (event.clientX - dragState.startX) * scale;
    const dy = (event.clientY - dragState.startY) * scale;
    if (!dragState.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      dragState.moved = true;
      window.clearTimeout(holdTimer);
      updatePreview();
      orbRig.classList.add('dragging');
    }
    const x = Math.round(clamp(dragState.originX + dx, bounds.minX, bounds.maxX));
    const y = Math.round(clamp(dragState.originY + dy, bounds.minY, bounds.maxY));
    if (currentOrbX !== x || currentOrbY !== y) setOrbCoords(x, y);
  });

  function finishOrbDrag(event) {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    window.clearTimeout(holdTimer);
    const { moved } = dragState;
    touchTap = event.pointerType === 'touch' && event.type === 'pointerup' && !moved;
    dragState = null;
    try {
      if (orb.hasPointerCapture?.(event.pointerId)) orb.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore release errors.
    }
    if (moved) {
      suppressNextOrbClick = true;
      window.setTimeout(() => { suppressNextOrbClick = false; }, 0);
      orbRig.classList.remove('dragging');
      ({ side: dockSide, yRatio } = snapOrb({ x: currentOrbX, y: currentOrbY }, geometry.vw, geometry.bounds));
      writeJson(window, ORB_STORAGE_KEY, { side: dockSide, yRatio: Number(yRatio.toFixed(4)) });
      syncGeometry();
    }
    resetIdleTimer();
    updatePreview();
  }
  orb.addEventListener('pointerup', finishOrbDrag);
  orb.addEventListener('pointercancel', finishOrbDrag);
  orb.addEventListener('contextmenu', event => event.preventDefault());

  // Android can suppress the compatibility click following a drag. Finish an
  // actual touch tap here and cancel its synthetic mouse click to open once.
  orb.addEventListener('touchend', event => {
    event.preventDefault();
    if (touchTap && event.touches.length === 0) dispatch('tap');
    touchTap = false;
  }, { passive: false });
  orb.addEventListener('click', () => {
    if (suppressNextOrbClick) { suppressNextOrbClick = false; return; }
    dispatch('tap');
  });

  // Swipe toward the docked edge to dismiss the sheet
  drawer.addEventListener('pointerdown', event => {
    event.stopPropagation();
    if (mode !== 'panel' || event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.target.closest?.('.record-chips, input, textarea')) return;
    swipeState = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, swiping: false, offset: 0 };
  });

  drawer.addEventListener('pointermove', event => {
    if (!swipeState || event.pointerId !== swipeState.pointerId) return;
    const direction = dockSide === 'right' ? 1 : -1;
    const dx = (event.clientX - swipeState.startX) * geometry.scale;
    const dy = (event.clientY - swipeState.startY) * geometry.scale;
    if (!swipeState.swiping) {
      if (dx * direction < SWIPE_THRESHOLD_PX || Math.abs(dx) < Math.abs(dy) * 1.35) return;
      swipeState.swiping = true;
      drawer.classList.add('swiping');
      try {
        drawer.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture issues on synthetic pointers.
      }
    }
    swipeState.offset = Math.max(0, dx * direction);
    drawer.style.setProperty('--swipe-x', `${Math.round(swipeState.offset * direction)}px`);
  });

  function finishDrawerSwipe(event) {
    if (!swipeState || event.pointerId !== swipeState.pointerId) return;
    const { swiping, offset } = swipeState;
    swipeState = null;
    if (!swiping) return;
    try {
      if (drawer.hasPointerCapture?.(event.pointerId)) drawer.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore release issues.
    }
    suppressNextDrawerClick = true;
    window.setTimeout(() => { suppressNextDrawerClick = false; }, 0);
    drawer.classList.remove('swiping');
    drawer.style.removeProperty('--swipe-x');
    if (event.type === 'pointerup' && offset >= SWIPE_DISMISS_PX) dispatch('close');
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
    if (event.key !== 'Escape' || !back()) return;
    event.stopPropagation();
    if (mode === 'collapsed') orb.focus();
  });

  for (const node of [orbRig, drawer, backdrop, dock.root]) stopGamePropagation(node);

  const onViewportResize = () => {
    viewportFrame ??= window.requestAnimationFrame(() => { viewportFrame = undefined; syncGeometry(); revealFocused(); });
  };
  window.addEventListener('resize', onViewportResize);
  window.visualViewport?.addEventListener('resize', onViewportResize);
  window.visualViewport?.addEventListener('scroll', onViewportResize);
  shadow.addEventListener('focusin', revealFocused);
  // A 180-degree flip moves the cutout without a resize event.
  const insetObserver = window.ResizeObserver && new window.ResizeObserver(onViewportResize);

  const stopListening = settings.listen((key, enabled) => {
    switches.get(key)?.setAttribute('aria-checked', String(enabled));
    dock.refresh(key, enabled);
    if (key === 'knownHands' || key === 'revealColumns' || key === 'revealOpacity') refreshReveals();
    if (key === 'orbPreview') { resetIdleTimer(); updatePreview(); }
  });

  root.append(safeProbe, backdrop, orbRig, dock.root, drawer);
  shadow.append(element('style', '', panelCss), root);
  document.body.append(host);
  for (const page of PAGES) if (page.tabs) subPanes.get(page.id).segments.select(activeTabs.get(page.id));
  selectPage(activePage);
  renderPins();
  setMode('collapsed');
  setLive(pokerCloud?.snapshot().automatic);
  insetObserver?.observe(safeProbe);

  return {
    open: () => setMode('panel'),
    close: () => setMode('collapsed'),
    back,
    dismissOutside,
    live: setLive,
    // Native insets and keyboard overlap, already converted to CSS pixels.
    setInsets({ keyboard = 0, ...insets }) {
      nativeInsets = insets;
      nativeKeyboard = keyboard;
      syncGeometry();
      revealFocused();
    },
    hitRegion: () => ({
      rect: (mode === 'dock' ? dock.root : orb).getBoundingClientRect(),
      expanded: mode === 'panel', dock: mode === 'dock',
    }),
    status(message) {
      if (status.textContent !== message) status.textContent = message;
      status.hidden = !message;
      orb.classList.toggle('has-status', Boolean(message));
    },
    dispose() {
      for (const timer of [idleTimer, dockTimer, holdTimer]) window.clearTimeout(timer);
      if (viewportFrame != null) window.cancelAnimationFrame(viewportFrame);
      insetObserver?.disconnect();
      window.removeEventListener('pointerdown', onPagePointer, true);
      window.removeEventListener('resize', onViewportResize);
      window.visualViewport?.removeEventListener('resize', onViewportResize);
      window.visualViewport?.removeEventListener('scroll', onViewportResize);
      stopListening();
      stopPokerCloud?.();
      stopDock?.();
      activateRewards?.(false);
      legacyPanel?.dispose();
      appearancePanel?.dispose();
      recordsPanel.dispose();
      cloudPanel.dispose();
      preview.dispose();
      host.remove();
    },
  };
}
