import { seriesSummary } from '../poker-cloud/panel.mjs';
import { stateMark } from './features.mjs';

// Two-character names fit a 64px cell. The full name stays in the accessible label.
const SHORT_LABELS = {
  knownHands: '明牌', cardSources: '来源', handGroups: '分组', deckHistory: '牌堆', skillCounts: '次数',
  handSort: '整牌', countdown: '读秒', blockBattleEffects: '特效', blockSkinEffects: '皮肤', blockHitEffects: '震动',
  pokerRecorder: '记牌', peixiuAssist: '裴秀', zhuohunAssist: '张飞', quanyuAssist: '孙权',
  xushaoAssist: '许劭', jiyuAssist: '济宇', sunhanhuaAssist: '寒华', wangmingshanAssist: '明山',
  quandaoCount: '权道', tianshuAssist: '天书', shanheGeneral: '换将', shanheNodes: '节点',
};

export function mountDock(element, settings, { names, pokerCloud, openPanel, resized }) {
  const root = element('div', 'dock');
  root.hidden = true;
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', '快捷浮窗');
  const grid = element('div', 'dock-grid');
  const live = element('div', 'dock-live');
  const summary = element('p', 'dock-summary');
  summary.setAttribute('role', 'status');
  const after = element('button', 'dock-action');
  const stop = element('button', 'dock-action dock-stop');
  const all = element('button', 'dock-all', '全部 ›');
  for (const button of [after, stop, all]) button.type = 'button';
  after.addEventListener('click', () => pokerCloud.action('afterThis'));
  stop.addEventListener('click', () => pokerCloud.action('stopSeries'));
  all.addEventListener('click', openPanel);
  live.hidden = true;
  live.append(summary, after, stop);
  root.append(grid, live, all);

  const cells = new Map();
  function setPins(pins) {
    cells.clear();
    grid.replaceChildren(...pins.map(key => {
      const button = element('button', 'dock-cell');
      button.type = 'button';
      button.setAttribute('role', 'switch');
      button.setAttribute('aria-label', names.get(key));
      button.setAttribute('aria-checked', String(settings.enabled(key)));
      button.append(stateMark(element), element('span', '', SHORT_LABELS[key] ?? names.get(key).slice(0, 4)));
      button.addEventListener('click', () => settings.set(key, !settings.enabled(key)));
      cells.set(key, button);
      return button;
    }));
    grid.hidden = !pins.length;
    resized();
  }

  function render() {
    const state = pokerCloud?.snapshot() ?? {};
    const { phase, automatic, stopAfter } = state;
    const height = `${live.hidden}${after.hidden}`;
    live.hidden = !automatic;
    if (automatic) {
      summary.textContent = seriesSummary(state);
      after.hidden = !['playing', 'settling'].includes(phase);
      after.disabled = Boolean(stopAfter);
      after.textContent = stopAfter ? '将停止' : '本局后停';
      stop.disabled = phase === 'cancelling';
      stop.textContent = phase === 'playing' ? '立即接管' : '停止连打';
      stop.classList.toggle('is-wide', after.hidden);
    }
    if (height !== `${live.hidden}${after.hidden}`) resized();
  }
  render();
  return {
    root, setPins, render,
    refresh(key, enabled) { cells.get(key)?.setAttribute('aria-checked', String(enabled)); },
  };
}
