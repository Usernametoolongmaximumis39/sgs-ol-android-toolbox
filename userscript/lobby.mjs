import { createGameAdapter } from '@toolbox/src/core/game.js';
import { ResourceScope } from '@toolbox/src/core/resources.js';
import { Settings } from '@toolbox/src/core/storage.js';
import { createCodeSources } from '@toolbox/src/plugins/daily-rewards/code-sources.js';
import { codeAttemptLabel } from '@toolbox/src/plugins/daily-rewards/codes.js';
import { createRewardsController } from '@toolbox/src/plugins/daily-rewards/controller.js';
import { rewardExclusions } from '@toolbox/src/plugins/daily-rewards/exclusions.js';
import { createNativeAdapter } from '@toolbox/src/plugins/daily-rewards/native.js';
import { createEffectController } from '@toolbox/src/plugins/effects/native.js';
import { findNativeListenerOwner } from '@toolbox/src/shared/native-manager.js';
import { isNativeNodeMounted } from '@toolbox/src/shared/native-tree.js';
import { installRoomNotice } from './room-notice.mjs';
import { read } from '@toolbox/src/shared/safe-read.js';

const managerEvents = {
  TimerManager: ['ClientPingMsg', 'MsgHeartAliveRep', 20096, 20202],
  ActivityManager: ['ClientJDInfoNtf', 'decodeClientNewJDInfoNtf'],
  GameGeneralManager: ['ClientGeneralFromRep'],
  ActivityGameDataManager: ['RksSWJGDataNtf'],
};
const managerChecks = {
  TimerManager: value => typeof value?.ServerDate?.getTime === 'function' && Number.isFinite(value.ServerDate.getTime()),
  ActivityManager: value => typeof value?.GetFestivalSignData === 'function' || typeof value?.SendDDZTLLAwardReq === 'function',
  GameGeneralManager: value => typeof value?.CanFreeOpenGeneral === 'function' || typeof value?.LampRewardReq === 'function',
  ActivityGameDataManager: value => typeof value?.SendClientGetWeekFreeBeanReq === 'function' || typeof value?.SendDDZ2023StreakWinAwardReq === 'function',
};
const broadcastEvents = ['CHAT_MARQUEE_ADD', 'CHAT_MARQUEE2023_ADD', 'CHAT_MARQUEE2023_ACT_ADD'];

// These are notification textures. Generic icons such as red item rarities remain visible.
const badgeTexture = /(?:^|\/)(?:common_red(?:2|_new)?|mainui_red2?|new_dot|TopRedPoint)(?:\.png)?(?:[?#]|$)/;
const badgeMethods = {
  ShowRedPoint: ['redPointTex', 'redPointTexture', 'redImg', 'redCountTxt'],
  ShowRedPointWithText: ['redPointTex', 'redPointTxt'],
  UpdateRedPointOverlayText: ['redPointTxt'],
  ShowRedDot: ['redDot'],
  UpdateRedNum: ['redDot', 'numDotNode'],
};
const badgeMethodNames = Object.keys(badgeMethods);
const badgeFields = [...new Set(Object.values(badgeMethods).flat())];
const childrenKeys = ['_children', '_extUIChild', 'Childs', 'textureList', 'drawContaniers'];

function descriptorOf(target, key) {
  for (let owner = target; owner; owner = Object.getPrototypeOf(owner)) {
    const descriptor = Object.getOwnPropertyDescriptor(owner, key);
    if (descriptor) return descriptor;
  }
}

function createVisibilityMasks(runtime) {
  const masks = new Map();

  function release(node) {
    const record = masks.get(node);
    masks.delete(node);
    record.active = false;
    if (Object.getOwnPropertyDescriptor(node, 'visible')?.get !== record.get) {
      if (!node.destroyed && record.nativeSet) {
        record.writing = true;
        try { Reflect.apply(record.nativeSet, node, [record.requested]); }
        finally { record.writing = false; }
      }
      return;
    }
    if (record.own) Object.defineProperty(node, 'visible', 'value' in record.own ? { ...record.own, value: record.requested } : record.own);
    else delete node.visible;
    if (!node.destroyed && record.nativeSet) Reflect.apply(record.nativeSet, node, [record.requested]);
    else if (!node.destroyed && !record.own) node.visible = record.requested;
  }

  function mask(node, key, matches = null) {
    if (!node || node.destroyed || !runtime.enabled(key) || typeof node.visible !== 'boolean' || masks.has(node) || masks.size >= 512) return;
    const own = Object.getOwnPropertyDescriptor(node, 'visible');
    const descriptor = descriptorOf(node, 'visible');
    if (!descriptor || own?.configurable === false || ('value' in descriptor && descriptor.writable === false) || (descriptor.get && !descriptor.set)) return;
    const record = { key, matches, own, nativeSet: descriptor.set, requested: node.visible, active: true, writing: false };
    const blocked = target => record.active && runtime.enabled(key) && (!matches || matches(target));
    record.get = function () {
      if (record.writing && descriptor.get) return Reflect.apply(descriptor.get, this, []);
      return blocked(this) ? false : record.requested;
    };
    function set(value) {
      record.requested = value;
      if (!record.nativeSet) return;
      record.writing = true;
      try { Reflect.apply(record.nativeSet, this, [blocked(this) ? false : value]); }
      finally { record.writing = false; }
    }
    Object.defineProperty(node, 'visible', { configurable: true, enumerable: own?.enumerable ?? true, get: record.get, set });
    masks.set(node, record);
    node.visible = record.requested;
  }

  runtime.cleanup(() => { for (const node of [...masks.keys()]) read(() => release(node)); });
  return {
    mask: (...args) => read(() => mask(...args)),
    refresh() {
      for (const [node, record] of masks) {
        if (node.destroyed || !runtime.enabled(record.key) || (record.matches && !read(() => record.matches(node)))) read(() => release(node));
      }
    },
  };
}

function installRemakePresentation(runtime, scope) {
  const visibility = createVisibilityMasks(runtime);
  const patched = new WeakMap();
  const windowManager = () => findNativeListenerOwner(runtime.dispatcher, ['OPEN_WINDOW'], target => typeof target?.GetWindowData === 'function');
  const isBadgeImage = node => badgeTexture.test(String(read(() => node.source?.url ?? node.texture?.url) || ''));

  function after(target, method, callback) {
    if (typeof target?.[method] !== 'function') return;
    let methods = patched.get(target);
    if (!methods) patched.set(target, methods = new Set());
    if (methods.has(method)) return;
    const result = read(() => scope.patch(target, method, original => function (...args) {
      const value = Reflect.apply(original, this, args);
      read(() => callback(this));
      return value;
    }));
    if (result) methods.add(method);
  }

  function hideBanners(scene) {
    const ModeScene = runtime.classes?.ModeScene;
    if (scene?.SceneName !== 'ModeScene' && scene?.sceneName !== 'ModeScene'
      && !(typeof ModeScene === 'function' && scene instanceof ModeScene)) return;
    const right = scene?.mainUI?.rightTop;
    const left = scene?.mainUI?.leftBottom;
    const maskRight = node => visibility.mask(node?.adBanner, 'blockBanners', banner => node.adBanner === banner);
    const maskLeft = node => visibility.mask(node?.bannerParent, 'blockBanners', banner => node.bannerParent === banner);
    maskRight(right);
    maskLeft(left);
    after(right, 'showAdView', maskRight);
    after(left, 'initModeSuggest', maskLeft);
    const chat = left?.commonChatBtn;
    after(chat, 'updateRedDot', node => {
      visibility.mask(node?.countBg, 'blockBadges');
      visibility.mask(node?.countTxt, 'blockBadges');
    });
    visibility.mask(chat?.countBg, 'blockBadges');
    visibility.mask(chat?.countTxt, 'blockBadges');
    visibility.mask(scene?.mainUI?.rightBottom?.btnMoreRed, 'blockBadges');
  }

  function hideBadges(scene) {
    if (!runtime.enabled('blockBadges')) return;
    const tab = runtime.classes?.SgsTabButton?.prototype;
    for (const [method, keys] of Object.entries(badgeMethods)) {
      after(tab, method, node => { for (const key of keys) visibility.mask(node[key], 'blockBadges'); });
    }
    const queue = [scene, runtime.window.Laya?.stage];
    const seen = new Set();
    for (let index = 0; index < queue.length && index < 1600; index++) {
      const node = queue[index];
      if (!node || typeof node !== 'object' || node.destroyed || seen.has(node)) continue;
      seen.add(node);
      if (isBadgeImage(node)) visibility.mask(node, 'blockBadges', isBadgeImage);
      if (badgeMethodNames.some(key => typeof read(() => node[key]) === 'function')) {
        for (const key of badgeFields) visibility.mask(read(() => node[key]), 'blockBadges');
      }
      for (const key of childrenKeys) {
        const children = read(() => node[key]);
        if (Array.isArray(children)) queue.push(...children.slice(0, Math.max(0, 1600 - queue.length)));
      }
    }
  }

  // The stock login queue needs its native continuation even when it does not open the ad.
  const queues = new WeakSet();
  function prepareLoginQueue() {
    const queue = findNativeListenerOwner(runtime.dispatcher, ['FIRSTLOING_INITED'], target =>
      typeof target?.ShowAdsAndSignBySequence === 'function' && typeof target.showWin === 'function' && typeof target.closePreWin === 'function');
    if (!queue || queues.has(queue)) return;
    const result = read(() => scope.patch(queue, 'showWin', original => function (name, ...args) {
      if (name === 'AdPushWindow' && runtime.enabled('blockSplash')) return this.closePreWin(name);
      return Reflect.apply(original, this, [name, ...args]);
    }));
    if (result) queues.add(queue);
  }

  const closingAds = new WeakSet();
  function closeOpenedAd() {
    if (!runtime.enabled('blockSplash')) return;
    const ad = read(() => windowManager()?.GetWindowData('AdPushWindow'));
    if (!ad || !ad.parent || ad.destroyed || ad.visible === false || ad.closeing || closingAds.has(ad) || typeof ad.Close !== 'function') return;
    closingAds.add(ad);
    queueMicrotask(() => {
      closingAds.delete(ad);
      if (!scope.closed && runtime.enabled('blockSplash') && ad.parent && !ad.destroyed && ad.visible !== false && !ad.closeing) read(() => ad.Close());
    });
  }

  function refresh() {
    const scene = runtime.scene();
    visibility.refresh();
    prepareLoginQueue();
    hideBanners(scene);
    hideBadges(scene);
  }

  runtime.on(runtime.dispatcher, 'OPENED_WINDOW', name => {
    if ((name?.WindowName || name) === 'AdPushWindow') closeOpenedAd();
  });
  runtime.on(runtime.dispatcher, 'EXECUTE_SWITCH_SCENE', () => queueMicrotask(() => { if (!scope.closed) refresh(); }));
  scope.interval(refresh, 900);
  refresh();
  closeOpenedAd();
  return refresh;
}

function createLobbyGame(runtime, scope) {
  const win = runtime.window;
  const classic = createGameAdapter(win, scope, null, { watchScene: false });
  const login = () => readyForRewards(runtime) ? read(() => runtime.classes?.DailySignWindow?.prototype?.loginMgr) : null;
  const proxy = () => read(() => login()?.proxy) || read(() => runtime.scene()?.proxy) || classic.getServerProxy();
  return {
    ...classic,
    getScene: runtime.scene,
    getDispatcher: () => runtime.dispatcher,
    getServerProxy: proxy,
    // Reuse current-client config pools. The classic archive endpoint points at a different build.
    loadConfigData: async name => read(() => classic.getConfigData(name)),
    getClass(name) {
      if (name === 'LoginManager') return login() || classic.getClass(name);
      const manager = managerEvents[name] && findNativeListenerOwner(proxy(), managerEvents[name], target => read(() => managerChecks[name](target)) === true);
      return manager || runtime.classes?.[name] || classic.getClass(name);
    },
    getSelf: () => classic.getSelf() || (read(() => runtime.game.IsViewerOrReplay()) === false ? read(() => runtime.game.CurrentPlayer) : null),
  };
}

export function readyForRewards(runtime) {
  const scene = runtime.scene();
  const name = scene?.SceneName || scene?.sceneName || scene?.name;
  const sceneTypes = [runtime.classes?.ModeScene, runtime.classes?.HallScene];
  return !!(scene && !scene.destroyed && scene.visible !== false && scene.initialized !== false
    && (['ModeScene', 'HallScene', 'ActivityModeScene'].includes(name) || sceneTypes.some(Type => typeof Type === 'function' && scene instanceof Type))
    && isNativeNodeMounted(scene, runtime.window.Laya?.stage, 64));
}

function readNativeMailGiftItems(runtime, mail) {
  const display = runtime.classes?.MailWindow?.prototype?.UpdateSystemContent;
  if (typeof display !== 'function') return undefined;
  const shape = Function.prototype.toString.call(display);
  if (!['.GetGiftInfo(', '.giftItems.forEach(', '.updateIdCount('].every(part => shape.includes(part))) return undefined;

  // Let the mailbox resolve the gift from its private catalog with inert view
  // fields. showMailDetail would also mark the message as read.
  const items = [];
  let displayed = 0;
  const row = {
    width: 0,
    pos() { displayed++; },
    updateIdCount(id, count) { items.push({ ItemID: Number(id), ItemNum: Number(count) }); },
  };
  const giftItems = new Proxy({ forEach() {} }, {
    get(target, key) {
      if (key === 'forEach') return target.forEach;
      if (displayed >= 1000) throw new RangeError('邮件礼包道具超出读取上限');
      return row;
    },
  });
  const view = { giftItems, teamTxt: {}, sendTimeTxt: {}, emailTitleTxt: {}, emailContTxt: {}, prizePanel: {}, attTxt: {},
    receiveBtn: {}, claimed: {}, giftNotFoundTips: {}, laterUpdateCont() {}, ChangeGetBtn() {} };
  const resolved = read(() => { Reflect.apply(display, view, [mail]); return true; });
  if (resolved && items.length && items.length === displayed && items.every(({ ItemID, ItemNum }) =>
    Number.isSafeInteger(ItemID) && ItemID > 0 && ItemID !== 9999404 && Number.isSafeInteger(ItemNum) && ItemNum > 0)) return items;
}

function createLobbyRewards(runtime, scope, game) {
  const storage = new Settings(runtime.window.localStorage, 'sgs-toolbox-remake:rewards:');
  const accountKey = account => `account:${encodeURIComponent(account)}:`;
  const codeSources = createCodeSources(runtime.window);
  const sources = {
    defaultUrl: codeSources.defaultUrl,
    serverSession: codeSources.serverSession,
    get communityConfirmations() { return codeSources.communityConfirmations; },
    readServer: url => codeSources.readServer(url, { signal: scope.signal }),
    shareCode: codeSources.shareCode,
  };
  const preferenceKeys = [...rewardExclusions.map(([key]) => key), 'mail', 'autoFlip'];
  const codePrefsRevision = 2;
  function effectiveOptions(saved) {
    const current = saved?.remakeCodeOptions === codePrefsRevision;
    const selections = Object.fromEntries(preferenceKeys
      .filter(key => typeof saved?.[key] === 'boolean').map(key => [key, saved[key]]));
    // Older queues mix hand-entered codes and clipboard text. Start the
    // public-list flow with a clean queue and an explicit opt-in.
    const queue = current && saved.codeInputVersion === 1 && typeof saved.codeText === 'string'
      ? { codeInputVersion: 1, codeText: saved.codeText } : {};
    return { ...selections, ...queue, schemaVersion: 2, remakeCodeOptions: codePrefsRevision,
      automatic: runtime.enabled('autoClaim'), sign: true, tasks: true, welfare: true, activities: true,
      codes: current && saved.codes === true, shareCodes: current && saved.shareCodes === true,
      serverCodes: true, clipboardCodes: false, codeServerUrl: sources.defaultUrl };
  }
  const settings = {
    get(key, fallback) {
      const existing = storage.get(key, fallback);
      return key.endsWith(':options') ? effectiveOptions(existing) : existing;
    },
    set(key, value) {
      storage.set(key, key.endsWith(':options') ? effectiveOptions({ ...value, remakeCodeOptions: codePrefsRevision }) : value);
    },
  };
  const adapter = createNativeAdapter({ window: runtime.window, game, scope }, () => readyForRewards(runtime));
  adapter.mailGiftItems = mail => readNativeMailGiftItems(runtime, mail);
  const signRows = adapter.signRows;
  const activeSignViews = new Set();
  const sign = runtime.classes?.DailySignWindow?.prototype;
  if (typeof sign?.InitItemList === 'function') scope.patch(sign, 'InitItemList', original => function (...args) {
    const result = Reflect.apply(original, this, args);
    activeSignViews.add(this);
    return result;
  });
  scope.add(() => activeSignViews.clear());
  adapter.signRows = () => {
    const current = signRows();
    if (current.length) return current;
    for (const view of activeSignViews) {
      if (view.destroyed) { activeSignViews.delete(view); continue; }
      if (Array.isArray(view.rewardList) && view.rewardList.length) return view.rewardList;
    }
    const today = read(() => game.getClass('LoginManager')?.TodayPriceVO);
    return today?.LoginDay > 0 && (today.Goods || today.goods) ? [today] : [];
  };

  const goods = adapter.goods;
  const nativeGoods = new Map();
  adapter.goods = id => {
    const configured = goods(id);
    if (configured) return configured;
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    if (nativeGoods.has(id)) return nativeGoods.get(id);
    const preview = runtime.classes?.SgxFPreviewWindow?.prototype?.updateUI;
    if (typeof preview !== 'function') return null;
    // The stock preview fills its list from the resource catalog before drawing its own UI.
    const shape = Function.prototype.toString.call(preview);
    if (!['.tipTxt.text', '.datas.push', '.emptyGroup.visible', '.updateList('].every(part => shape.includes(part))) return null;
    const probe = { tipTxt: {}, emptyGroup: {}, datas: [], updateList() {} };
    const current = read(() => { Reflect.apply(preview, probe, [[id], '']); return probe.datas[0]; });
    if (Number(current?.ID) !== id || !(current?.name || current?.Name)) return null;
    if (nativeGoods.size >= 4096) nativeGoods.clear();
    nativeGoods.set(id, current);
    return current;
  };

  // The toolbox's general welfare planner also supports buying a tree item.
  // Keep its earned privilege-card rewards and other normal claims in this port.
  const manager = adapter.manager;
  const welfare = new WeakMap();
  adapter.manager = name => {
    const native = manager(name);
    if (name !== 'WelfareManger' || !native) return native;
    if (!welfare.has(native)) welfare.set(native, new Proxy(Object.create(null), {
      get(_target, key) {
        if (key === 'JbpUserData' || key === 'ReqJbpInfo') return undefined;
        const value = Reflect.get(native, key, native);
        return typeof value === 'function' ? value.bind(native) : value;
      },
    }));
    return welfare.get(native);
  };

  const controller = createRewardsController({ adapter, settings, scope, sources });
  const permitted = new Set([...preferenceKeys, 'codes', 'shareCodes']);

  const codeRecords = account => account ? storage.get(accountKey(account) + 'permanent-attempts', {}) || {} : {};
  function snapshot() {
    const state = controller.snapshot();
    const codeResults = Object.entries(codeRecords(state.account)).filter(([key, entry]) => key.startsWith('code:') && entry?.status)
      .sort(([, a], [, b]) => (b.at || 0) - (a.at || 0)).slice(0, 12)
      .map(([key, entry]) => ({ label: codeAttemptLabel(key).replace(/^兑换码 · /, ''), status: entry.status, text: entry.text || '' }));
    return { ...state, codeResults };
  }

  function setOption(key, enabled) {
    if (!permitted.has(key) || typeof enabled !== 'boolean') return false;
    return controller.options({ [key]: enabled });
  }

  return {
    snapshot, setOption,
    updateAutomatic(automatic) {
      controller.options({ automatic });
      if (automatic) void controller.run();
    },
    subscribe(listener) { return controller.subscribe(() => listener(snapshot())); },
  };
}

export function installLobby(runtime) {
  const scope = new ResourceScope();
  runtime.cleanup(() => scope.dispose());
  const game = createLobbyGame(runtime, scope);
  installRoomNotice(runtime, game);
  const effectKeys = { ad: 'blockSplash', notice: 'blockBroadcast' };
  const currentEffects = () => Object.fromEntries(Object.entries(effectKeys).map(([key, id]) => [key, runtime.enabled(id)]));
  const effectsGame = { ...game, getServerProxy() {
    const owner = findNativeListenerOwner(runtime.dispatcher, broadcastEvents,
      value => typeof value?.ShowMarquee === 'function' && typeof value.HideAllMarquee === 'function');
    return owner ? runtime.dispatcher : game.getServerProxy();
  } };
  const effects = createEffectController({ window: runtime.window, game: effectsGame, scope, settings: {
    get: key => runtime.enabled(effectKeys[key]),
    set() {},
  } });
  const refreshNative = installRemakePresentation(runtime, scope);
  const rewards = createLobbyRewards(runtime, scope, game);
  let claiming = runtime.enabled('autoClaim');
  runtime.onSettings(() => {
    effects.setMany(currentEffects());
    refreshNative();
    const next = runtime.enabled('autoClaim');
    if (claiming === next) return;
    claiming = next;
    rewards.updateAutomatic(claiming);
  });
  return { game, effects: effects.getStatus, rewards: rewards.snapshot, rewardControls: rewards };
}
