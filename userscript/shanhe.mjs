import { generalChangeIds, generalChangeText, hasSwapPrivilege, swapOrderText } from '@toolbox/src/plugins/shanhetu/general-preview.js';
import { buildConfig, list, nodePreview, plain } from '@toolbox/src/plugins/shanhetu/model.js';
import { createNativeAdapter } from '@toolbox/src/plugins/shanhetu/native.js';
import { installShanheBattleMedia } from './shanhe/battle-media.mjs';
import { createNodeDetails, NODE_FONT } from './shanhe/details.mjs';
import { createNodeGestures } from './shanhe/gestures.mjs';
import { mapGeometry, placeNearNodes, positionOnMap } from './shanhe/layout.mjs';

const GENERAL_WINDOW = 'RogueSelectGeneralWindow';
const MAP_SCENE = 'RogueSmallMapScene';
const NODE_HINT_COOLDOWN_MS = 30 * 60 * 1000;
const read = action => {
  try { return action(); } catch { return undefined; }
};

function eventCallers(dispatcher, event) {
  const handlers = read(() => dispatcher._events[event]);
  return (Array.isArray(handlers) ? handlers : [handlers]).map(handler => handler?.caller).filter(Boolean);
}

function cachedWindow(dispatcher, name) {
  for (const caller of eventCallers(dispatcher, 'OPEN_WINDOW')) {
    const data = read(() => caller.GetWindowData?.(name));
    const popup = data?.window ?? data;
    if (popup?.parent && popup.visible !== false && !popup.destroyed) return popup;
  }
  return null;
}

function resolveConfig(source, classes) {
  const config = buildConfig({ hd_roguelike: source });
  const spell = id => {
    const item = read(() => classes.Skill.GetInstance(Number(id)));
    return item && { id: Number(id), name: plain(item.Name), desc: plain(item.Describe) };
  };
  const card = id => {
    const item = read(() => classes.NormalCard.GetInstance(Number(id), false));
    return item && { ...item.cardInfo, id: Number(id), name: plain(item.cardName ?? item.CardName), desc: plain(item.FirstSkill?.Describe) };
  };
  // The remastered client already indexes the card and skill definitions used
  // by these maps. Cache only definitions actually read by the toolbox model.
  const lookup = (cache, load) => ({
    get(id) {
      if (!cache.has(id)) {
        const value = load(id);
        if (value?.name) cache.set(id, value);
      }
      return cache.get(id);
    },
  });
  config.spells = lookup(config.spells, spell);
  config.cards = lookup(config.cards, card);
  const items = config.items;
  const itemDefinitions = new Map([
    ...config.tables.Spell.map(row => [String(row.id), () => config.spells.get(String(row.spellid))]),
    ...config.tables.Card.map(row => [String(row.id), () => config.cards.get(String(row.cardid))]),
  ]);
  config.items = { get(id) {
    const item = items.get(id);
    const definition = itemDefinitions.get(id)?.();
    if (item && definition?.name) {
      Object.assign(item, { name: definition.name, desc: definition.desc });
      itemDefinitions.delete(id);
    }
    return item;
  } };
  return config;
}

function mountBadge(laya, layer, node) {
  const { Sprite, Text } = laya;
  const badge = new Sprite(), caption = new Text();
  badge.name = 'sgs-remake-shanhe-node-' + node.id;
  badge.mouseEnabled = true;
  caption.font = NODE_FONT;
  caption.fontSize = 22;
  caption.bold = true;
  caption.color = '#fff3d9';
  caption.align = 'center';
  caption.valign = 'middle';
  caption.overflow = 'hidden';
  caption.mouseEnabled = false;
  badge.addChild(caption);
  layer.addChild(badge);
  return { badge, caption };
}

function sizeBadge(laya, { badge, caption, node }) {
  const name = [...String(node.name || node.city || '节点信息')];
  const title = name.length > 7 ? name.slice(0, 6).join('') + '…' : name.join('');
  if (caption.text !== title) {
    caption.text = title;
    const width = Math.max(60, Math.ceil(caption.textWidth) + 20), height = 34;
    badge.size(width, height);
    caption.size(width, height);
    badge.hitArea = new laya.Rectangle(0, 0, width, height);
    badge.graphics.clear();
    badge.graphics.drawRect(0, 0, width, height, '#1c1713', '#ad8b59', 1);
  }
}

function placeBadges(window, layer, scene, entries) {
  const geometry = mapGeometry(window, layer, scene);
  if (!geometry) { layer.visible = false; return; }
  layer.visible = true;
  const specs = entries.flatMap(({ node, city, badge }) => {
    const anchor = geometry.bounds(city);
    return anchor ? [{ id: node.id, anchor, variants: [{ w: badge.width, h: badge.height }] }] : [];
  });
  let positions = placeNearNodes(geometry, specs);
  if (positions.size < specs.length) positions = placeNearNodes(geometry, specs, false);
  for (const { node, badge } of entries) {
    const rect = positions.get(node.id);
    badge.visible = Boolean(rect);
    if (rect) positionOnMap(geometry, badge, rect);
  }
}

export function installShanhe(runtime) {
  installShanheBattleMedia(runtime);
  const { window, dispatcher } = runtime;
  const native = createNativeAdapter({
    game: {
      getScene: () => runtime.scene(),
      getSelf: () => runtime.game?.SelfSeat?.UserInfo,
    },
  });
  const entries = new Map();
  let manager = null, unbindManager = null;
  let configSource = null, config = null, configFailed = null;
  let cityRoot = null, layer = null, details = null, expanded = false;
  let hintedMap = null, nextNodeHintAt = 0;
  let loginManager, unbindLogin;
  let lastPreview = null, pendingPreview = null, previewQueued = false;
  let refreshQueued = false, disposed = false;
  const gestures = createNodeGestures(runtime, () => {
    if (!layer || !runtime.enabled('shanheNodes')) return;
    expanded = !expanded;
    refresh();
  });

  function showPreview(popup, pool, reopen = false) {
    if (disposed || !runtime.enabled('shanheGeneral') || !popup?.parent || popup.destroyed
      || popup.visible === false) return;
    if ('canChange' in popup && !popup.canChange) { lastPreview = null; return; }
    // New clients store the selected difficulty's pool on the window. An empty
    // window pool must not revive stale candidates from the scene manager.
    if ('swapPool' in popup) pool = read(() => popup.swapPool);
    else if (pool === undefined) {
      const current = runtime.scene();
      const owner = read(() => current.rlManager) || read(() => current.pveMgr);
      pool = read(() => owner.GeneralPool);
    }
    const ids = generalChangeIds(pool);
    if (!ids?.length) { lastPreview = null; return; }
    const privilege = hasSwapPrivilege(popup, pool);
    const signature = `${privilege}:${ids.join(',')}`;
    if (!reopen && lastPreview?.popup === popup && lastPreview.signature === signature) return;
    const names = Object.fromEntries(ids.map(id => [id, read(() => runtime.classes.GeneralCard.GetInstance(id)?.CardName)]));
    const text = (privilege ? swapOrderText : generalChangeText)(ids, names);
    dispatcher.ShowTextPrompt?.(text.replaceAll(', ', '、').replaceAll('\n', '，'));
    lastPreview = { popup, signature };
  }

  function queuePreview(popup, pool, reopen) {
    pendingPreview = { popup, pool, reopen: reopen || (pendingPreview?.popup === popup && pendingPreview.reopen) };
    if (previewQueued) return;
    previewQueued = true;
    queueMicrotask(() => {
      previewQueued = false;
      const next = pendingPreview; pendingPreview = null;
      if (next) showPreview(next.popup, next.pool, next.reopen);
    });
  }

  function recoverPreview() {
    const popup = cachedWindow(dispatcher, GENERAL_WINDOW);
    if (!popup) { lastPreview = null; return; }
    if (pendingPreview?.popup !== popup) showPreview(popup);
  }

  function clearMap() {
    gestures.clear();
    details?.clear();
    details = null;
    expanded = false;
    if (layer && !layer.destroyed) layer.destroy(true);
    layer = cityRoot = null;
    entries.clear();
  }

  function resetNodeHint() {
    hintedMap = null;
    nextNodeHintAt = 0;
  }

  function syncLoginManager() {
    const next = read(() => runtime.classes.DailySignWindow.prototype.loginMgr);
    if (next === loginManager) return;
    unbindLogin?.();
    loginManager = next;
    unbindLogin = runtime.on(loginManager, 'LOGIN_SUCESS', resetNodeHint);
  }

  function refresh() {
    const current = runtime.scene();
    const MapClass = runtime.classes[MAP_SCENE];
    const onMap = current && !current.destroyed
      && ((typeof MapClass === 'function' && current instanceof MapClass) || current.SceneName === MAP_SCENE);
    if (!onMap || current !== hintedMap) hintedMap = null;
    const activeMap = runtime.enabled('shanheNodes') && onMap;
    const nextManager = activeMap ? current.pveMgr : null;
    if (manager !== nextManager) {
      clearMap();
      unbindManager?.();
      manager = nextManager;
      unbindManager = manager ? native.subscribe(manager, queueRefresh) : null;
    }
    const host = activeMap && current.CityRoot;
    const laya = window.Laya;
    if (!host || host.destroyed || !manager || !laya?.Text || !laya?.Point || !laya?.Rectangle) { clearMap(); return; }
    const configer = read(() => runtime.classes.RogueLikeBigMapScene.prototype.rlConfiger);
    const rawConfig = read(() => configer.configData);
    if (!rawConfig?.Root || rawConfig === configFailed) { clearMap(); return; }
    if (rawConfig !== configSource) {
      try {
        config = resolveConfig(rawConfig, runtime.classes);
        configSource = rawConfig;
      } catch (error) {
        configFailed = rawConfig;
        window.console.warn('[山河图] 节点配置读取失败', error);
        clearMap();
        return;
      }
    }
    let snapshot;
    try { snapshot = native.snapshot(manager); } catch { clearMap(); return; }
    const activeIds = new Set();
    if (cityRoot !== host || layer?.destroyed) {
      clearMap();
      cityRoot = host;
      layer = new laya.Sprite();
      layer.name = 'sgs-remake-shanhe-nodes';
      layer.mouseThrough = true;
      host.addChild(layer);
      details = createNodeDetails(runtime, layer, current);
    }
    // Connector graphics are informational. Keep the original city hit areas
    // reachable even when a detail card or line is drawn over them.
    layer.mouseEnabled = !expanded;
    const cities = new Set();
    let topOrder = 0;
    for (const child of host._children ?? []) {
      if (child === layer) continue;
      topOrder = Math.max(topOrder, child.zOrder ?? 0);
      if (typeof child.onClickCity === 'function') cities.add(child);
    }
    if (current.raid) cities.add(current.raid);
    layer.zOrder = topOrder + 1;
    // The map can promote a native node with setChildIndex after setting its zOrder.
    const topIndex = host.numChildren - 1;
    if (host.getChildIndex(layer) !== topIndex) host.setChildIndex(layer, topIndex);
    if (!expanded) details.clear();
    for (const location of list(snapshot.chapterData?.locations, 256)) {
      const id = Number(location.location);
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      const city = current.getCityItemById?.(id) || current.cityItemDic?.getNumberKey(id);
      if (!city || city.destroyed || city.visible === false) continue;
      cities.add(city);
      if (!Number(location.event) || city.HasEvent === false) continue;
      const node = nodePreview(config, location, snapshot, false);
      if (node.type === 'camp') {
        cities.delete(city);
        continue;
      }
      const entry = entries.get(id) ?? {};
      entry.node = node;
      entry.city = city;
      if (expanded) {
        entry.badge?.destroy(true);
        entry.badge = entry.caption = null;
      } else {
        if (!entry.badge) Object.assign(entry, mountBadge(laya, layer, node));
        sizeBadge(laya, entry);
        cities.add(entry.badge);
      }
      entries.set(id, entry);
      activeIds.add(id);
    }
    for (const [id, entry] of entries) {
      if (activeIds.has(id)) continue;
      entry.badge?.destroy(true);
      entries.delete(id);
    }
    gestures.sync([...cities]);
    if (expanded) details.show([...entries.values()]);
    else placeBadges(window, layer, current, [...entries.values()]);
    if (activeIds.size && layer.visible && hintedMap !== current && typeof dispatcher.ShowTextPrompt === 'function') {
      hintedMap = current;
      const now = Date.now();
      if (now >= nextNodeHintAt) {
        nextNodeHintAt = now + NODE_HINT_COOLDOWN_MS;
        dispatcher.ShowTextPrompt('双击或长按节点查看信息卡片');
      }
    }
  }

  function queueRefresh() {
    if (refreshQueued || disposed) return;
    refreshQueued = true;
    queueMicrotask(() => {
      refreshQueued = false;
      if (!disposed) refresh();
    });
  }

  const chooser = runtime.classes[GENERAL_WINDOW]?.prototype;
  for (const method of ['enterWindow', 'UpdateWindow']) {
    if (typeof chooser?.[method] !== 'function') continue;
    runtime.patch(chooser, method, original => function (...args) {
      const result = Reflect.apply(original, this, args);
      queuePreview(this, args[0], method === 'enterWindow');
      return result;
    });
  }
  const map = runtime.classes[MAP_SCENE]?.prototype;
  for (const method of ['createChildren', 'initMap', 'updateChapterData', 'OnStageResize']) {
    if (typeof map?.[method] !== 'function') continue;
    runtime.patch(map, method, original => function (...args) {
      const result = Reflect.apply(original, this, args);
      queueRefresh();
      return result;
    });
  }
  runtime.on(dispatcher, 'EXECUTE_SWITCH_SCENE', sceneName => {
    if (sceneName === 'LoginScene') resetNodeHint();
    queueRefresh();
    queueMicrotask(() => {
      if (disposed) return;
      syncLoginManager();
      recoverPreview();
    });
  });
  runtime.on(window.Laya.stage, window.Laya.Event.RESIZE, queueRefresh);
  runtime.onSettings(() => {
    if (runtime.enabled('shanheGeneral')) recoverPreview();
    else { lastPreview = null; pendingPreview = null; }
    if (!runtime.enabled('shanheNodes')) clearMap();
    queueRefresh();
  });
  runtime.cleanup(() => {
    disposed = true;
    pendingPreview = lastPreview = null;
    unbindManager?.();
    clearMap();
  });
  syncLoginManager();
  recoverPreview();
  queueRefresh();
}
