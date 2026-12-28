import { ResourceScope } from '@toolbox/src/core/resources.js';
import { createGameAdapter } from '@toolbox/src/core/game.js';
import { REVEAL_COLUMN_LEVELS, REVEAL_OPACITY_LEVELS } from '@toolbox/src/shared/card-reveals.js';

export const controls = [
  ['牌局', [['knownHands', '明牌'], ['cardSources', '手牌来源'], ['handGroups', '理牌分组'], ['deckHistory', '牌堆与弃牌'], ['skillCounts', '技能次数'], ['handSort', '整牌'], ['countdown', '出牌读秒'],
    ['blockBattleEffects', '屏蔽对局特效'], ['blockSkinEffects', '屏蔽皮肤动效'], ['blockHitEffects', '屏蔽震动与老仙'],
    ['pokerRecorder', '三国斗地主记牌'], ['peixiuAssist', '裴秀辅助'],
    ['zhuohunAssist', '魔张飞辅助'], ['quanyuAssist', '魔孙权辅助'], ['xushaoAssist', '许劭辅助'], ['jiyuAssist', '济宇辅助'],
    ['sunhanhuaAssist', '孙寒华辅助'], ['wangmingshanAssist', '王明山辅助'], ['quandaoCount', '权道数量'], ['tianshuAssist', '天书辅助']]],
  ['大厅', [['blockSplash', '屏蔽开屏广告'], ['blockBanners', '屏蔽首页横幅'], ['blockEdict', '屏蔽全服诏令'], ['blockBroadcast', '屏蔽出货弹幕'], ['blockBadges', '屏蔽红点'], ['autoClaim', '自动领取']]],
  ['山河图', [['shanheGeneral', '预判换将卡'], ['shanheNodes', '节点信息']]],
  ['外观', [['unlockFifthGradeEffects', '本地解锁五阶特效']]],
];

const defaults = Object.fromEntries(controls.flatMap(([, options]) => options.map(([key]) => [key, true])));
defaults.autoClaim = false;
defaults.unlockFifthGradeEffects = false;
defaults.blockBattleEffects = false;
defaults.blockSkinEffects = false;
defaults.blockHitEffects = false;
defaults.orbPreview = true;
defaults.tianshuGuide = true;
// Preserve the remake's single scrollable row and fully opaque card faces.
export const revealOptions = [
  ['revealColumns', '每行张数', REVEAL_COLUMN_LEVELS, 5],
  ['revealOpacity', '不透明度', REVEAL_OPACITY_LEVELS, 100],
];
const levels = new Map();
for (const [key, , choices, value] of revealOptions) {
  levels.set(key, choices);
  defaults[key] = value;
}
function validSetting(key, value) {
  return typeof key === 'string' && Object.hasOwn(defaults, key)
    && (levels.has(key) ? levels.get(key).includes(value) : typeof value === 'boolean');
}
const storageKey = 'sgsol-toolbox:remake-test:settings-v1';
const noop = () => {};

export function createSettings(window) {
  const values = { ...defaults };
  const listeners = new Set();
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey));
    for (const key of Object.keys(values)) {
      if (validSetting(key, saved?.[key])) values[key] = saved[key];
    }
  } catch (error) {
    window.console.warn('[工具箱重制版] 设置读取失败', error);
  }
  return {
    get: key => values[key],
    enabled: key => values[key] === true,
    snapshot: () => ({ ...values }),
    listen: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    set(key, value) {
      if (!validSetting(key, value)) return false;
      if (values[key] === value) return true;
      values[key] = value;
      try { window.localStorage.setItem(storageKey, JSON.stringify(values)); }
      catch (error) { window.console.warn('[工具箱重制版] 设置保存失败', error); }
      for (const listener of listeners) {
        try { listener(key, value); }
        catch (error) { window.console.error('[工具箱重制版] 刷新设置失败', error); }
      }
      return true;
    },
  };
}

export function currentScene(window) {
  const stage = window.Laya?.stage;
  const visible = node => node && !node.destroyed && node.visible !== false;
  const sceneLayer = stage?._children?.find(node => node.name === 'SceneLayer' || node.layerOrder === 2);
  const layers = sceneLayer?._children;
  let rendered;
  for (let i = (layers?.length ?? 0) - 1; i >= 0; i--) {
    if (visible(layers[i])) { rendered = layers[i]; break; }
  }
  // The rendered scene can switch before the router updates CurrentScene.
  if (rendered?.SceneName) return rendered;
  const dispatcher = window.GameEventDispatcher?.I?.();
  const listeners = dispatcher?._events?.SWITCH_SCENE;
  for (const handler of Array.isArray(listeners) ? listeners : [listeners]) {
    const scene = handler?.caller?.CurrentScene;
    if (visible(scene)) return scene;
  }
  // Before the scene router is registered, walk the visible stage from front to back.
  const stack = [stage], seen = new Set();
  while (stack.length) {
    const node = stack.pop();
    if (!visible(node) || seen.has(node)) continue;
    seen.add(node);
    if (node.SceneName) return node;
    if (Array.isArray(node._children)) for (const child of node._children) stack.push(child);
  }
  return null;
}

export function createRuntime(window, settings) {
  const scope = new ResourceScope();
  let classic;
  const runtime = {
    window, scope,
    get classes() { return window.Laya?.ClassUtils?._classMap ?? {}; },
    get game() { return window.GameContext; },
    get dispatcher() { return window.GameEventDispatcher?.I?.(); },
    get adapter() { return classic ??= createGameAdapter(window, scope, null, { watchScene: false }); },
    fallbackServerProxy: () => runtime.adapter.getServerProxy(),
    scene: () => currentScene(window),
    enabled: settings.enabled,
    setting: settings.get,
    setSetting: settings.set,
    onSettings: listener => scope.add(settings.listen(listener)),
    cleanup: disposer => scope.add(disposer),
    on(target, event, listener) {
      if (typeof target?.on !== 'function' || typeof target?.off !== 'function') return noop;
      const caller = {};
      target.on(event, caller, listener);
      return scope.add(() => target.off(event, caller, listener));
    },
    patch(target, method, wrapper) {
      if (typeof target?.[method] !== 'function') return noop;
      return scope.patch(target, method, wrapper);
    },
    dispose() { return scope.dispose() ?? []; },
  };
  return runtime;
}

export function gameReady(window) {
  const classes = window.Laya?.ClassUtils?._classMap;
  return Boolean(window.Laya?.stage && window.GameContext && window.GameEventDispatcher?.I?.()
    && classes?.ModeScene && classes?.DailySignWindow);
}
