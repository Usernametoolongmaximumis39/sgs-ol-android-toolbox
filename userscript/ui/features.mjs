import { rewardExclusions } from '@toolbox/src/plugins/daily-rewards/exclusions.js';
import { revealOptions } from '../runtime.mjs';
import { createIcon } from './icons.mjs';

// Filled with a tick when on, hollow when off, so state never relies on colour alone.
export function stateMark(element) {
  const mark = element('span', 'state-mark');
  mark.setAttribute('aria-hidden', 'true');
  return mark;
}

export function createTileSwitch(element, key, label, settings, register, { className = '' } = {}) {
  const button = element('button', ['tile-switch', className].filter(Boolean).join(' '));
  button.type = 'button';
  button.dataset.option = key;
  button.setAttribute('role', 'switch');
  const detail = element('small', 'tile-detail');
  detail.hidden = true;
  const text = element('span', 'tile-text');
  text.append(element('span', 'tile-title', label), detail);
  button.append(stateMark(element), text);
  button.setAttribute('aria-checked', String(settings.enabled(key)));
  button.addEventListener('click', () => settings.set(key, !settings.enabled(key)));
  register?.(key, button);
  return { button, detail };
}

export function createSegments(element, label, entries, select) {
  const node = element('div', 'segments');
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', label);
  const buttons = entries.map(([value, text, accessibleLabel]) => {
    const button = element('button', '', text);
    button.type = 'button';
    if (accessibleLabel) button.setAttribute('aria-label', accessibleLabel);
    button.addEventListener('click', () => select(value));
    node.append(button);
    return [value, button];
  });
  return { node, select(value) { for (const [id, button] of buttons) button.setAttribute('aria-pressed', String(id === value)); } };
}

export function mountReveals(element, section, settings) {
  const group = element('div', 'reveal-options');
  group.append(element('h2', 'section-heading', '明牌显示'));
  const rows = revealOptions.map(([key, title, choices, fallback]) => {
    const opacity = key === 'revealOpacity';
    const segments = createSegments(element, '明牌' + title, choices.map(value => [value,
      opacity ? value + '%' : String(value), opacity ? '不透明度 ' + value + '%' : '每行 ' + value + ' 张']),
    value => settings.set(key, value));
    const row = element('div', 'reveal-option');
    row.append(element('span', '', title), segments.node);
    group.append(row);
    return { key, fallback, segments };
  });
  section.append(group);
  function refresh() {
    group.hidden = !settings.enabled('knownHands');
    for (const { key, fallback, segments } of rows) segments.select(settings.get?.(key) ?? fallback);
  }
  refresh();
  return refresh;
}

export function mountRewards(element, section, master, masterDetail, rewards) {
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
    const button = element('button');
    button.type = 'button';
    button.dataset.rewardOption = key;
    button.setAttribute('aria-label', accessibleLabel);
    if (state === 'aria-checked') button.setAttribute('role', 'switch');
    if (key === 'shareCodes') button.title = '只分享游戏确认兑换成功的兑换码。';
    button.append(stateMark(element), element('span', '', label));
    button.addEventListener('click', () => rewards.setOption(key, !rewards.snapshot().config[key]));
    actions.append(button);
    return { key, button, state };
  });
  codes.append(element('span', '', '兑换码'), actions);
  const rewardStatus = element('p', 'native-status');
  rewardStatus.setAttribute('role', 'status');
  section.append(categories, codes, rewardStatus);

  function render(state = rewards.snapshot()) {
    master.disabled = !state.accountReady;
    masterDetail.textContent = state.config.automatic ? '已开启，可在下方跳过奖励' : '开启后可选择跳过的奖励';
    masterDetail.hidden = false;
    categories.hidden = !state.config.automatic;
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
  let unsubscribe;
  return active => {
    if (!active) { unsubscribe?.(); unsubscribe = undefined; }
    else if (!unsubscribe) { render(); unsubscribe = rewards.subscribe(render); }
  };
}

export function mountLegacyCards(document, element, container, legacyCards, closePanel) {
  const section = element('section', 'section-block');
  const actions = element('div', 'legacy-actions');
  const reminders = element('div', 'tile-grid');
  const rows = legacyCards.snapshot().cards.map(card => {
    const action = element('button', 'action-tile');
    action.type = 'button';
    action.append(createIcon(document, 'cardVip'), element('span', '', card.name));
    action.addEventListener('click', () => legacyCards.select(card.type));

    const reminder = element('button', 'tile-switch');
    reminder.type = 'button';
    reminder.setAttribute('role', 'switch');
    reminder.setAttribute('aria-label', `${card.name}到期提醒`);
    const text = element('span', 'tile-text');
    const condition = element('small', 'tile-detail');
    text.append(element('span', 'tile-title', '到期提醒'), condition);
    reminder.append(stateMark(element), text);
    reminder.addEventListener('click', () => legacyCards.setReminder(card.type));

    actions.append(action);
    reminders.append(reminder);
    return { action, reminder, condition };
  });
  const status = element('p', 'native-status');
  status.setAttribute('role', 'status');
  section.append(element('h2', 'section-heading', '旧周月卡'), actions, reminders, status);
  container.append(section);

  let wasConfirming = false, active = false, last;
  function render(state = legacyCards.snapshot()) {
    const close = state.confirming && !wasConfirming;
    wasConfirming = state.confirming;
    if (close) closePanel();
    if (!active) return;
    if (last && last.busy === state.busy && last.ready === state.ready && last.status === state.status &&
        state.cards.every((card, i) => card.active === last.cards[i].active && card.remind === last.cards[i].remind)) return;
    last = state;
    for (const [index, row] of rows.entries()) {
      const card = state.cards[index];
      row.action.disabled = !state.ready || state.busy;
      row.reminder.disabled = !state.ready;
      row.reminder.setAttribute('aria-checked', String(card.remind));
      const condition = card.active === true ? '有效' : card.active === false ? '到期/未开通' : '未知';
      row.condition.textContent = `${card.name} · ${condition}`;
    }
    status.textContent = state.ready ? state.status : '进入大厅后可查询旧卡';
    status.hidden = !status.textContent;
  }
  return {
    setActive(value) { active = value; if (active) render(); },
    dispose: legacyCards.subscribe(render),
  };
}

export function mountAppearance(window, document, element, container, appearance, grade, closePanel, isVisible) {
  const section = element('section', 'section-block');
  const actions = element('div', 'appearance-grid');
  function picker(key, label, flag, iconName, reason, className = '') {
    const button = element('button', ['appearance-tile', className].filter(Boolean).join(' '));
    const note = element('small', 'tile-detail', reason);
    const text = element('span', 'tile-text');
    text.append(element('span', '', label), note);
    button.type = 'button';
    button.append(createIcon(document, iconName), text);
    button.addEventListener('click', () => {
      if (key === 'restore') appearance.restore();
      else if (appearance.open(key)) closePanel();
      render();
    });
    return { button, flag, note };
  }
  const buttons = [
    picker('background', '背景', 'background', 'bg', '大厅或牌局中可用'),
    picker('bubble', '泡泡', 'wardrobe', 'bubble', '大厅中可用'),
    picker('cards', '卡面与卡背', 'wardrobe', 'cards', '大厅中可用'),
    picker('primary', '主将皮肤', 'primary', 'primarySkin', '牌局选将后可用'),
    picker('secondary', '副将皮肤', 'secondary', 'secondarySkin', '有副将时可用'),
  ];
  for (const { button } of buttons) actions.append(button);
  const overseas = element('div', 'appearance-grid');
  const overseasButtons = [
    ['yjcm', '一将成名皮肤', 'primarySkin'],
    ['mobile', '移动版皮肤', 'secondarySkin'],
  ].map(([source, label, iconName]) => {
    const button = element('button', 'appearance-tile');
    const note = element('small', 'tile-detail', '牌局选将后可用');
    const text = element('span', 'tile-text');
    text.append(element('span', '', label), note);
    button.type = 'button';
    button.append(createIcon(document, iconName), text);
    button.addEventListener('click', () => { void openOverseas(source); });
    overseas.append(button);
    return { button, note };
  });
  const restore = picker('restore', '恢复游戏外观', 'hasChoices', 'restore', '当前没有本地外观', 'appearance-restore');
  buttons.push(restore);
  const status = element('p', 'native-status');
  status.setAttribute('role', 'status');
  const catalogue = element('section', 'cross-picker');
  catalogue.hidden = true;
  const pickerTitle = element('h2', 'section-heading');
  const slotRow = element('div', 'segments');
  const search = element('input', 'cross-search');
  search.type = 'search';
  search.placeholder = '搜索武将或皮肤';
  search.setAttribute('aria-label', '搜索外服皮肤');
  const pickerStatus = element('p', 'native-status');
  const list = element('div', 'cross-list');
  const pickerActions = element('div', 'cross-actions');
  const closePicker = element('button', 'action-tile', '关闭目录');
  closePicker.type = 'button';
  pickerActions.append(closePicker);
  catalogue.append(pickerTitle, slotRow, search, pickerStatus, list, pickerActions);
  const { button: dynamic, detail: dynamicNote } = createTileSwitch(element, 'unlockDynamic', '解锁动态皮肤', {
    enabled: () => appearance.snapshot().unlockDynamic,
    set: () => { appearance.toggleDynamic(); render(); },
  });
  dynamic.title = '让有原生动态资源的武将皮肤在本机播放动态';
  dynamicNote.textContent = '登录游戏后可用';
  section.append(element('h2', 'section-heading', '本地外观，仅自己可见'), actions,
    element('h2', 'section-heading', '外服皮肤，仅自己可见'), overseas, catalogue, dynamic, grade, status, restore.button);
  container.append(section);

  let overseasSource = 'yjcm', overseasSlot = 'primary';
  async function openOverseas(source, slot = overseasSlot) {
    if (!appearance.cross) return;
    overseasSource = source;
    overseasSlot = slot;
    catalogue.hidden = false;
    pickerTitle.textContent = source === 'mobile' ? '移动版皮肤' : '一将成名皮肤';
    pickerStatus.textContent = '正在读取目录…';
    list.replaceChildren();
    const state = await appearance.cross.open(source, slot);
    search.value = state.query || '';
    renderPicker(state);
  }
  let pickerKey = '';
  function renderPicker(state = appearance.cross?.snapshot().picker) {
    if (!state) { catalogue.hidden = true; pickerKey = ''; return; }
    const key = JSON.stringify([state.source, state.slot, state.query, state.loading, state.error, state.rows.map(row => row.source + ':' + row.id)]);
    if (key === pickerKey && !catalogue.hidden) return;
    pickerKey = key;
    catalogue.hidden = false;
    pickerStatus.textContent = state.error || (state.loading ? '正在读取目录…' : `共 ${state.rows.length} 款`);
    pickerStatus.hidden = !pickerStatus.textContent;
    slotRow.replaceChildren();
    for (const [slot, label, enabled] of [
      ['primary', appearance.snapshot().overseas?.primaryName || '主将', appearance.snapshot().primary],
      ['secondary', appearance.snapshot().overseas?.secondaryName || '副将', appearance.snapshot().secondary],
    ]) {
      const button = element('button', '', label);
      button.type = 'button';
      button.disabled = !enabled;
      button.setAttribute('aria-pressed', String(overseasSlot === slot));
      button.addEventListener('click', () => { void openOverseas(overseasSource, slot); });
      slotRow.append(button);
    }
    list.replaceChildren();
    for (const entry of state.rows) {
      const button = element('button', 'cross-row');
      button.type = 'button';
      button.append(element('span', 'cross-name', entry.name), element('small', 'tile-detail', entry.general));
      button.addEventListener('click', async () => {
        pickerStatus.textContent = '正在应用皮肤…';
        const ok = await appearance.cross.choose(entry);
        if (ok) { catalogue.hidden = true; closePanel(); }
        else renderPicker(appearance.cross.snapshot().picker);
        render();
      });
      list.append(button);
    }
  }
  search.addEventListener('change', () => { void appearance.cross.search(search.value).then(renderPicker); });
  closePicker.addEventListener('click', () => { appearance.cross.close(); catalogue.hidden = true; });

  function render() {
    if (!isVisible()) return;
    const state = appearance.snapshot();
    for (const { button, flag, note } of buttons) {
      button.disabled = !state[flag];
      note.hidden = !!state[flag];
    }
    for (const { button, note } of overseasButtons) {
      button.disabled = !state.primary;
      note.hidden = !!state.primary;
    }
    dynamic.disabled = !state.dynamicReady;
    dynamicNote.hidden = !!state.dynamicReady;
    dynamic.setAttribute('aria-checked', String(state.unlockDynamic === true));
    const message = state.status || '';
    if (status.textContent !== message) status.textContent = message;
    status.hidden = !message;
    renderPicker(state.overseas?.picker);
  }
  section.addEventListener('focusin', render);
  let timer;
  return {
    setActive(active) {
      if (!active) { window.clearInterval(timer); timer = undefined; return; }
      render();
      timer ??= window.setInterval(render, 300);
    },
    dispose: () => window.clearInterval(timer),
  };
}
