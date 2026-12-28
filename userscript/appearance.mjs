import { Settings } from '@toolbox/src/core/storage.js';
import { wrapWallpaperClick } from '@toolbox/src/plugins/backgrounds/official-wallpaper.js';
import { ResourceScope } from '@toolbox/src/core/resources.js';
import { findNativeListenerOwner } from '@toolbox/src/shared/native-manager.js';
import { resolveSkinManager } from '@toolbox/src/plugins/skins/runtime.js';
import { installAppearanceRenderer } from './appearance-render.mjs';
import { installCrossSkins } from './cross-skins.mjs';
import { installDynamicSkinTest } from './dynamic-skin.mjs';

const positiveId = value => Number.isSafeInteger(value) && value > 0;
const nativeId = value => Number.isSafeInteger(value) && value >= 0;
const sections = {
  background: ['背景', 3, 'BgSetView'],
  cards: ['卡牌', 5, 'HandCardsView'],
  bubble: ['泡泡', 6, 'DialogueBubbleView'],
};

function ancestor(node, owner) {
  for (let depth = 0; node && depth < 40; node = node.parent, depth++) if (node === owner) return true;
  return false;
}

export function installAppearance(runtime, game, inLobby) {
  const scope = new ResourceScope();
  const storage = new Settings(runtime.window.localStorage, 'sgsol-toolbox:remake-test:appearance:');
  const marker = {};
  const dispatcher = runtime.dispatcher;
  const click = runtime.window.Laya?.Event?.CLICK ?? 'click';
  const native = name => runtime.classes[name]?.prototype;
  const notify = message => dispatcher?.ShowTextPrompt?.(message);
  const account = () => String(game.getSelf()?.ClientId || '');
  const skinWindows = new Map();
  const localWardrobes = new Set();
  const localPreviews = new Map();
  let session, wardrobe, status = '';
  const current = () => session?.id === account() ? session.choices : null;
  const render = installAppearanceRenderer(runtime, game, current);
  const battleWallpaper = () => runtime.game.IsViewerOrReplay?.() === false
    && typeof runtime.scene()?.wallPaper?.SetWallPaperById === 'function';
  const selfSeat = () => current() && runtime.game.IsViewerOrReplay?.() === false
    && runtime.scene()?.SelfSeatUi ? runtime.game.SelfSeat : null;

  function closeLocalWindows() {
    for (const [view, picker] of skinWindows) {
      releasePicker(view);
      if (!picker.fromToolbox) continue;
      clearNativeSkinChoice(view);
      if (!view.destroyed) view.Close();
    }
    for (const windows of [localPreviews, localWardrobes]) {
      for (const view of windows.keys()) {
        if (view.parent && !view.destroyed && !view.closeing) view.Close?.();
      }
      windows.clear();
    }
  }

  function refresh() {
    const id = account();
    if (id !== (session?.id ?? '')) {
      closeLocalWindows();
      wardrobe = null;
      status = '';
      const saved = id && storage.get(id, {});
      const choices = {};
      for (const key of ['background', 'bubble', 'face', 'back']) {
        if ((key === 'face' || key === 'back' ? nativeId : positiveId)(saved?.[key])) choices[key] = saved[key];
      }
      if (saved?.skins && typeof saved.skins === 'object') {
        choices.skins = Object.fromEntries(Object.entries(saved.skins).filter(([key, value]) => positiveId(Number(key))
          && nativeId(value?.id) && typeof value.dynamic === 'boolean' && positiveId(value.form)));
      }
      if (saved?.crossSkins && typeof saved.crossSkins === 'object') {
        choices.crossSkins = Object.fromEntries(Object.entries(saved.crossSkins).filter(([key, value]) => positiveId(Number(key))
          && (value?.source === 'yjcm' || value?.source === 'mobile') && positiveId(value?.id)
          && typeof value.name === 'string' && typeof value.general === 'string'));
      }
      choices.unlockDynamic = saved?.unlockDynamic !== false;
      session = id ? { id, choices } : null;
    }
    render();
  }

  function save(change, message) {
    try {
      if (!current()) return false;
      const choices = { ...session.choices, ...change };
      storage.set(session.id, choices);
      session.choices = choices;
      render();
      status = message ?? '';
      if (message) notify(message);
      return true;
    } catch (error) {
      status = error?.message || '本地外观应用失败';
      notify(status);
      return false;
    }
  }

  function openWindow(name, ...args) {
    if (typeof dispatcher?.ShowWindowAfterCloseOther !== 'function') throw new Error('游戏窗口尚未就绪');
    dispatcher.ShowWindowAfterCloseOther(name, null, ...args);
  }

  const windowManager = () => findNativeListenerOwner(dispatcher, ['HIDE_WINDOW', 'OPEN_WINDOW'],
    owner => typeof owner?.GetWindowData === 'function' && typeof owner.IsWindowShow === 'function');

  function wardrobeActive(index) {
    return current() && wardrobe?.id === session.id && !wardrobe.view.destroyed && !wardrobe.view.closeing
      && wardrobe.view.visible !== false && wardrobe.view.viewStack?.selectedIndex === index;
  }
  const inWardrobe = (node, index) => wardrobeActive(index) && ancestor(node, wardrobe.view);
  function isLocalWardrobe(node) {
    for (let depth = 0; node && depth < 40; node = node.parent, depth++) if (localWardrobes.has(node)) return true;
    return false;
  }
  const localOption = (button, selected) => {
    button.visible = true;
    button.enabled = !selected;
    button.Gray = selected;
    button.label = selected ? '本地使用中' : '本地使用';
  };

  const sgx = native('SgxWindow');
  runtime.patch(sgx, 'enterWindow', original => function (tab, item, type, request, ...args) {
    if (wardrobe?.view === this) wardrobe = null;
    localWardrobes.delete(this);
    if (request?.marker === marker) {
      localWardrobes.add(this);
      if (request.id === session?.id) wardrobe = { view: this, ...request };
    }
    return original.call(this, tab, item, type, ...args);
  });
  runtime.patch(sgx, 'destroy', original => function (...args) {
    localWardrobes.delete(this);
    if (wardrobe?.view === this) wardrobe = null;
    return original.apply(this, args);
  });
  function selectTab(view, section) {
    const [label, target] = sections[section];
    const index = view.infoList?.indexOf(label);
    if (!(index >= 0) || !view.tabGroup) {
      notify(`当前账号的原生「${label}」目录尚未开放`);
      return false;
    }
    view.tabGroup.SelectedValue = index;
    if (view.viewStack?.selectedIndex !== target) view.onTabClick(index);
    return true;
  }
  runtime.patch(sgx, 'initTab', original => function (...args) {
    const result = original.apply(this, args);
    if (wardrobe?.view === this && current()) selectTab(this, wardrobe.section);
    return result;
  });

  const preview = native('BgPreviewWindow');
  runtime.patch(dispatcher, 'A', original => function (name, ...args) {
    if (name === 'BgPreviewWindow' && wardrobeActive(3)) {
      args[2] = { marker, id: session.id, battle: wardrobe.battle, wardrobe: wardrobe.view };
    }
    return original.call(this, name, ...args);
  });
  runtime.patch(preview, 'enterWindow', original => function (id, normal, request, ...args) {
    localPreviews.delete(this);
    if (request?.marker === marker) localPreviews.set(this, request);
    return original.call(this, id, normal, ...args);
  });
  runtime.patch(preview, 'destroy', original => function (...args) {
    localPreviews.delete(this);
    return original.apply(this, args);
  });
  function wallpaperId(view) {
    const entry = localPreviews.get(view);
    if (!entry || !current() || entry.id !== session.id || entry.battle && runtime.game.IsViewerOrReplay?.() !== false) return 0;
    const id = view.centerId;
    const row = positiveId(id) && view.dataList?.find(vo => vo?.ID === id);
    return row && row.IsInPlatform !== false && row.IsSamePower !== false ? id : 0;
  }
  runtime.patch(preview, 'setBg', original => function (...args) {
    if (!localPreviews.get(this)?.battle) return original.apply(this, args);
    // The preview already draws its own backdrop. Keep the live table's
    // background in place until the player explicitly chooses local use.
    if (this.centerId > 0) {
      this.refreshBtn();
      this.updateBackground();
    }
  });
  runtime.patch(preview, 'refreshBtn', original => function (...args) {
    if (!localPreviews.has(this)) return original.apply(this, args);
    const id = wallpaperId(this);
    this.buyBtnRoot.visible = false;
    if (id) localOption(this.useBtn, current().background === id);
    else this.useBtn.visible = false;
  });
  runtime.patch(preview, 'useBg', original => function (...args) {
    const entry = localPreviews.get(this);
    if (!entry) return original.apply(this, args);
    const id = wallpaperId(this);
    if (!id || !save({ background: id }, '已在本机使用背景')) return;
    if (!entry.battle) { this.refreshBtn(); return; }
    this.Close();
    if (entry.wardrobe?.parent && !entry.wardrobe.destroyed && !entry.wardrobe.closeing) entry.wardrobe.Close();
  });

  const bubbles = native('DialogueBubbleView');
  function bubbleId(view) {
    const selected = view.selectData;
    return selected && view.dataArr?.includes(selected) ? view.getPreviewGoodsId(selected) : 0;
  }
  runtime.patch(bubbles, 'updatePreviewState', original => function (...args) {
    if (!inWardrobe(this, 6)) return original.apply(this, args);
    const id = bubbleId(this);
    if (positiveId(id)) {
      localOption(this.previewText, current().bubble === id);
      this.tipsTxt.text = '仅本机显示';
    } else this.previewText.visible = false;
  });
  runtime.patch(bubbles, 'onClickAction', original => function (...args) {
    if (!isLocalWardrobe(this)) return original.apply(this, args);
    if (!inWardrobe(this, 6)) return;
    const id = bubbleId(this);
    if (positiveId(id) && save({ bubble: id }, '已在本机使用泡泡')) this.updatePreviewState();
  });

  const cards = native('HandCardsView');
  function cardChoice(view) {
    const vo = view.selectCardVo;
    if (!vo || !nativeId(vo.Id) || !view.curCardVoArr?.includes(vo)) return null;
    const [face, back] = view.getTabButtonGroupDatas();
    const key = vo.Type === face?.value ? 'face' : vo.Type === back?.value ? 'back' : null;
    return key && { key, id: vo.Id };
  }
  function updateCardButton(view) {
    const choice = cardChoice(view);
    view.usingTex.visible = view.gotoBtn.visible = false;
    view.tipsTxt.visible = !!choice;
    view.tipsTxt.text = '仅本机显示';
    if (choice) localOption(view.useBtn, current()[choice.key] === choice.id);
    else view.useBtn.visible = false;
  }
  runtime.patch(cards, 'itemClick', original => function (...args) {
    const result = original.apply(this, args);
    if (inWardrobe(this, 5)) updateCardButton(this);
    return result;
  });
  runtime.patch(cards, 'onClickUse', original => function (...args) {
    if (!isLocalWardrobe(this)) return original.apply(this, args);
    if (!inWardrobe(this, 5)) return;
    const choice = cardChoice(this);
    if (choice && save({ [choice.key]: choice.id }, choice.key === 'face' ? '已在本机使用卡面' : '已在本机使用卡背')) updateCardButton(this);
  });

  const skin = native('SelectSkinWindow');
  function releasePicker(view) {
    const picker = skinWindows.get(view);
    if (!picker) return;
    skinWindows.delete(view);
    picker.items?.dispose();
  }
  function clearNativeSkinChoice(view) {
    view.isSelectOrigin = false;
    view.closeSelectSkinId = view.usingSkinID;
  }
  function canPickSkin(picker) {
    if (!picker || !current() || picker.id !== session.id || picker.scene !== runtime.scene()) return false;
    const seat = selfSeat();
    if (!seat) return false;
    if (picker.draft) return true;
    if (picker.slot === 'primary') return seat.GeneralId === picker.general;
    if (picker.slot === 'secondary') return seat.General2Id === picker.general;
    return seat.GeneralId === picker.general || seat.General2Id === picker.general;
  }

  runtime.patch(skin, 'enterWindow', original => function (id, time, showTime, timeout, request, ...args) {
    releasePicker(this);
    const fromToolbox = request?.marker === marker;
    const picker = { id: fromToolbox ? request.id : session?.id, general: Number(id), scene: runtime.scene(),
      fromToolbox, slot: fromToolbox ? request.slot : null, draft: !fromToolbox && time > 0 };
    if (positiveId(picker.general) && canPickSkin(picker)) skinWindows.set(this, picker);
    return original.apply(this, fromToolbox ? [id, time, showTime, timeout, ...args] : arguments);
  });
  runtime.patch(skin, 'sortList', original => function (...args) {
    const picker = skinWindows.get(this);
    if (!canPickSkin(picker) || !Array.isArray(this.list)) return original.apply(this, args);
    let result;
    if (!picker.fromToolbox) {
      const catalogue = this.list.slice();
      result = original.apply(this, args);
      if (!Array.isArray(this.list)) return result;
      const nativeSkins = new Set(this.list.map(vo => vo.skinID));
      this.list = this.list.concat(catalogue.filter(vo => !nativeSkins.has(vo.skinID)));
    }
    const manager = resolveSkinManager(game);
    this.list = this.list.map(vo => {
      const quality = vo.skinlevel1?.();
      const owned = Boolean(manager?.GetSkinListBySkinID(vo.skinID)?.length);
      return { vo, quality: Number.isFinite(quality) ? quality : -1, owned };
    }).sort((a, b) => b.quality - a.quality || Number(b.owned) - Number(a.owned))
      .map(({ vo }) => vo);
    return result;
  });
  runtime.patch(skin, 'initSkinListData', original => function (...args) {
    if (!skinWindows.get(this)?.fromToolbox) return original.apply(this, args);
    this.closeSelectDynamicState = 0;
    if (this.initSelectListData()) this.Close();
  });

  runtime.patch(skin, 'updateContent', original => function (...args) {
    const picker = skinWindows.get(this);
    if (!picker) return original.apply(this, args);
    picker.items?.dispose(); // Native refresh can reuse and rebind the same tile.
    const result = original.apply(this, args);
    if (skinWindows.get(this) !== picker || !canPickSkin(picker)) return result;
    const itemScope = picker.items = new ResourceScope();
    for (const item of this.selectView?.skinComItems ?? []) {
      const row = item.skinShowData;
      const button = item.skinItemView;
      const id = row?.skinBaseVo?.skinID;
      if (item.HasSkin !== false || row?.isGeneral || !button || !positiveId(id) || !this.skinVolist?.includes(row)) continue;
      const { general } = picker;
      const nativeClick = item.onItemClick;
      wrapWallpaperClick(itemScope, button, click, item, nativeClick, (...clickArgs) => {
        if (itemScope.closed || !canPickSkin(picker) || this.destroyed || this.visible === false || this.closeing
          || item.skinShowData !== row || !this.skinVolist?.includes(row)) return;
        if (item.HasSkin !== false) return nativeClick.apply(item, clickArgs);
        const form = positiveId(item.CurDynamicState) && item.CurDynamicState <= (row.skinBaseVo.FormCount ?? Infinity)
          ? item.CurDynamicState : 1;
        const dynamic = Boolean(row.skinBaseVo.SeatAnimateUrl);
        const crossSkins = { ...current().crossSkins };
        delete crossSkins[general];
        if (!save({ skins: { ...current().skins, [general]: { id, dynamic, form } },
          crossSkins: Object.keys(crossSkins).length ? crossSkins : undefined }, '已在本机使用武将皮肤')) return;
        // Keep draft confirmation on the native close path without equipping a server skin.
        clearNativeSkinChoice(this);
        this.Close();
      });
    }
    return result;
  });
  runtime.patch(skin, 'itemClick', original => function (item, ...args) {
    const picker = skinWindows.get(this);
    if (item?.HasSkin === true && canPickSkin(picker) && this.skinVolist?.includes(item.skinShowData)
      && (current().skins?.[picker.general] || current().crossSkins?.[picker.general])) {
      const skins = { ...current().skins };
      const crossSkins = { ...current().crossSkins };
      delete skins[picker.general];
      delete crossSkins[picker.general];
      save({ skins: Object.keys(skins).length ? skins : undefined,
        crossSkins: Object.keys(crossSkins).length ? crossSkins : undefined });
    }
    return original.call(this, item, ...args);
  });
  runtime.patch(skin, 'Close', original => function (...args) {
    releasePicker(this);
    return original.apply(this, args);
  });
  runtime.patch(skin, 'destroy', original => function (...args) {
    releasePicker(this);
    return original.apply(this, args);
  });

  const cross = installCrossSkins(runtime, game, current, save);
  const dynamicSkin = installDynamicSkinTest(runtime);
  scope.interval(() => { refresh(); cross.refresh(); dynamicSkin.refresh(); }, 300);
  runtime.cleanup(() => {
    scope.dispose();
    closeLocalWindows();
    wardrobe = null;
  });
  refresh();
  return {
    snapshot() {
      const seat = selfSeat();
      const choices = current();
      const overseas = cross.snapshot();
      return {
        wardrobe: !!choices && inLobby(),
        background: !!choices && (inLobby() || battleWallpaper()),
        dynamicReady: !!choices,
        unlockDynamic: choices?.unlockDynamic === true,
        primary: !!seat?.General && positiveId(seat.GeneralId),
        secondary: !!seat?.General2 && positiveId(seat.General2Id),
        hasChoices: !!choices && (choices.unlockDynamic === true || ['background', 'bubble', 'face', 'back', 'skins', 'crossSkins']
          .some(key => choices[key] !== undefined)),
        status: overseas.status || status,
        overseas,
        dynamicSkin: dynamicSkin.snapshot(),
      };
    },
    cross,
    open(section) {
      try {
        refresh();
        if (!current()) return false;
        const request = { marker, id: session.id };
        const manager = windowManager();
        if (Object.hasOwn(sections, section)) {
          const [label, , className] = sections[section];
          const battle = section === 'background' && battleWallpaper();
          if (!(battle || inLobby()) || !sgx || !native(className) || section === 'background' && !preview) {
            throw new Error(section === 'background' ? '进入大厅或牌局后可打开原生背景' : `回大厅后可打开原生「${label}」`);
          }
          if (manager?.IsWindowShow('SgxWindow')) {
            if (wardrobe && manager.GetWindowData('SgxWindow') === wardrobe.view) {
              wardrobe.battle = battle;
              return selectTab(wardrobe.view, section);
            }
            throw new Error('请先关闭游戏中已打开的个性化窗口');
          }
          openWindow('SgxWindow', 0, 0, 0, { ...request, section, battle });
        } else {
          const seat = selfSeat();
          const general = section === 'primary' ? seat?.GeneralId : section === 'secondary' ? seat?.General2Id : 0;
          if (!skin || !positiveId(general)) throw new Error('进入牌局并选将后可打开原生皮肤');
          if (manager?.IsWindowShow('SelectSkinWindow')) throw new Error('请先关闭游戏中已打开的皮肤窗口');
          openWindow('SelectSkinWindow', general, 0, false, 0, { ...request, general, slot: section });
        }
        status = '';
        return true;
      } catch (error) {
        status = error?.message || '打开原生窗口失败';
        notify(status);
        return false;
      }
    },
    toggleDynamic() {
      const choices = current();
      if (!choices) return;
      const unlockDynamic = !choices.unlockDynamic;
      save({ unlockDynamic }, unlockDynamic ? '已开启本地动态皮肤解锁' : '已关闭本地动态皮肤解锁');
    },
    restore() {
      save({ background: undefined, bubble: undefined, face: undefined, back: undefined, skins: undefined,
        crossSkins: undefined, unlockDynamic: false }, '已恢复游戏外观');
    },
  };
}
