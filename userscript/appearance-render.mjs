import { ResourceScope } from '@toolbox/src/core/resources.js';
import { withVisualValues } from '@toolbox/src/plugins/skins/local-presentation.js';

const backgroundEvent = 'BACKGROUND_USEDID_GOT';
const chatChannels = new Set([3, 6, 7]);
const withoutRank = name => typeof name === 'string' ? name.replace(/^\[\d+\]/, '') : '';
const sameSkin = (left, right) => left?.id === right?.id && left?.dynamic === right?.dynamic && left?.form === right?.form;

function drawSkin(avatar, apply, args, { dynamic, form }) {
  const general = avatar.generalCard;
  // The native avatar reads the dynamic flag and writes the form.
  avatar.generalCard = Object.create(general, {
    IsDynamic: { value: dynamic },
    JueXingState: { value: form, writable: true },
  });
  try { return apply.apply(avatar, args); }
  finally { avatar.generalCard = general; }
}

function voiceSkin(general, { id, form }) {
  return [general, { SkinId: id, skinId: id, SkinItemId: id, DySkinType: form, jueXingState: form }];
}

function bindSkinVoices(scope, seat, getSkins) {
  const choiceFor = (general, skins) => general && !general.IsShibing && skins?.[general.CardId];

  for (const method of ['PlaySkillSound', 'PlaySkillHurtSound']) {
    if (typeof seat[method] !== 'function') continue;
    scope.patch(seat, method, original => function (...args) {
      const play = () => original.apply(this, args);
      const skins = this === seat && args[0]?.IsGeneral && getSkins();
      if (!skins) return play();
      const local = [seat.General, seat.General2].filter(general => choiceFor(general, skins));
      if (!local.length) return play();
      const values = local.map(general => voiceSkin(general, choiceFor(general, skins)));
      const findOwner = seat.GetSkillFromWhichGeneral;
      if (method === 'PlaySkillSound' && typeof findOwner === 'function') {
        // The native mixer would otherwise randomly substitute equipped voice lines.
        values.push([seat, { GetSkillFromWhichGeneral(...ownerArgs) {
          const owner = findOwner.apply(this, ownerArgs);
          return local.includes(owner) ? null : owner;
        } }]);
      }
      return withVisualValues(values, play);
    });
  }

  if (typeof seat.PlayDeadSound === 'function') {
    scope.patch(seat, 'PlayDeadSound', original => function (general, ...args) {
      const play = () => original.call(this, general, ...args);
      if (this !== seat || !general || !(general.CardId === seat.GeneralId || general.CardId === seat.General2Id)) return play();
      const choice = choiceFor(general, getSkins());
      // IsSelf selects the custom voice mixer in this method. Let it play the resolved DeadSoundUrl.
      return choice ? withVisualValues([voiceSkin(general, choice), [seat, { IsSelf: false }]], play) : play();
    });
  }
}

export function installAppearanceRenderer(runtime, game, current) {
  const scope = new ResourceScope();
  const dispatcher = runtime.dispatcher;
  let seatScope, seat, ui, wallpaper, background, bubble, cardFace, cardBack;
  const avatars = new Map();
  const live = () => runtime.game.IsViewerOrReplay?.() === false && !!current();
  const selfSeat = () => live() ? runtime.game.SelfSeat : null;
  const scene = () => runtime.scene();

  function refreshCards(target, owner) {
    if (!target || target.destroyed || !owner) return;
    const hand = target.cardContainer?.CardUis ?? target.cardContainer?.cardUis ?? [];
    for (const card of Array.isArray(hand) ? hand : []) {
      if (!card || card.destroyed) continue;
      card.RefreshCurrentCardFace?.(owner);
    }
  }

  function restoreBubble() {
    if (bubble?.view.parent && !bubble.view.destroyed && bubble.view.lastGoodsId === bubble.local) {
      bubble.view.SetBackGround(bubble.original);
    }
    bubble = null;
  }

  function bindSeat(nextSeat, nextUi) {
    seatScope?.dispose();
    restoreBubble();
    avatars.clear();
    seat = nextSeat;
    ui = nextUi;
    cardFace = cardBack = undefined;
    if (!seat) return;
    seatScope = new ResourceScope();
    const target = seat, targetUi = ui;
    bindSkinVoices(seatScope, target, () => selfSeat() === target && current()?.skins);
    if (!ui) return;
    const own = Object.getOwnPropertyDescriptor(target, 'AppearanceData');
    let native = own;
    for (let proto = Object.getPrototypeOf(target); !native && proto; proto = Object.getPrototypeOf(proto)) {
      native = Object.getOwnPropertyDescriptor(proto, 'AppearanceData');
    }
    if (native?.get && own?.configurable !== false) {
      const get = function () {
        const data = native.get.call(this);
        const choices = selfSeat() === this && current();
        if (choices?.face === undefined && choices?.back === undefined) return data;
        return { ...data, card_face_id: choices.face ?? data?.card_face_id, card_back_id: choices.back ?? data?.card_back_id };
      };
      Object.defineProperty(target, 'AppearanceData', { configurable: true, enumerable: native.enumerable, get });
      seatScope.add(() => {
        if (Object.getOwnPropertyDescriptor(target, 'AppearanceData')?.get !== get) return;
        if (own) Object.defineProperty(target, 'AppearanceData', own);
        else delete target.AppearanceData;
        if (cardFace !== undefined || cardBack !== undefined) refreshCards(targetUi, target);
      });
    }
    if (typeof targetUi.ShowChatMessage === 'function') {
      seatScope.patch(targetUi, 'ShowChatMessage', original => function (message, ...args) {
        const choice = selfSeat() === target && this.Seat === target && current()?.bubble;
        const name = withoutRank(target.PlayerInfo?.Nickname ?? game.getSelf()?.NickName);
        if (!(choice > 0) || !name || withoutRank(message?.SpokerMan) !== name
          || !chatChannels.has(message.ChannelNum) || message.IsQuickChatMsg) {
          return original.call(this, message, ...args);
        }
        // Give only the renderer a copy. The chat model is shared with history and transport.
        const fields = Object.getOwnPropertyDescriptors(message);
        fields.GoodsBaseID = { configurable: true, value: choice };
        const display = Object.create(Object.getPrototypeOf(message), fields);
        const result = original.call(this, display, ...args);
        const view = this.otherTopManager?.chatBubleView;
        if (view?.lastGoodsId === choice) bubble = { view, local: choice, original: message.GoodsBaseID };
        return result;
      });
    }
  }

  function desiredSkin(avatar, state) {
    if (selfSeat() !== seat || avatar.GeneralCard !== state.general || state.general.IsShibing) return null;
    const choices = current();
    const [equippedId, , , , equippedForm] = state.nativeArgs;
    const selected = choices?.skins?.[state.id];
    if (selected) {
      const dynamic = selected.dynamic && (choices.unlockDynamic || selected.nativeDynamic === true
        || (selected.id === equippedId && state.general.IsDynamic));
      return { id: selected.id, form: selected.form, dynamic: !!dynamic };
    }
    if (!choices?.unlockDynamic || state.general.IsDynamic) return null;
    const vo = avatar.skinBaseVO;
    const form = equippedForm || state.general.JueXingState || state.general.DySkinType || 1;
    const resolvedId = equippedId || avatar.defaultDynamicSkinId?.();
    if (!(resolvedId > 0) || vo?.skinID !== resolvedId || !vo.SeatAnimateUrl || !vo.ShowFormDynamic?.(form)) return null;
    return { id: equippedId, form, dynamic: true };
  }

  function updateAvatar(avatar, general, id, nativeId) {
    if (!avatar || avatar.destroyed || typeof avatar.SetSkin !== 'function' || !general || !(id > 0)) return;
    let state = avatars.get(avatar);
    if (!state) {
      state = {};
      avatars.set(avatar, state);
      const original = avatar.SetSkin;
      const clearPendingMask = () => {
        if (state.applied?.dynamic && typeof avatar.DynamicShowSkinMask === 'function') {
          runtime.window.Laya?.timer?.clear(avatar, avatar.DynamicShowSkinMask);
        }
      };
      state.restore = () => {
        if (state.applied && !avatar.destroyed && avatar.GeneralCard === state.general) {
          clearPendingMask();
          state.applied = null;
          drawSkin(avatar, original, state.nativeArgs, { dynamic: state.general.IsDynamic, form: state.general.JueXingState });
        }
      };
      state.draw = choice => {
        if (!choice.dynamic) clearPendingMask();
        const args = [choice.id, state.nativeArgs[1] ?? avatar.x, '', 0, choice.form, false, false];
        const result = drawSkin(avatar, original, args, choice);
        state.applied = choice;
        return result;
      };
      seatScope.add(state.restore);
      if (typeof avatar.canShowDynamic === 'function') {
        seatScope.patch(avatar, 'canShowDynamic', apply => function (...args) {
          // The native image/effect callbacks run after SetSkin returns.
          const choice = state.applied;
          if (choice && selfSeat() === seat && this.GeneralCard === state.general) {
            return choice.dynamic && !seat.IsDead && this.isShowDyNamic !== false
              && !!this.skinBaseVO?.SeatAnimateUrl && !!this.skinBaseVO.ShowFormDynamic?.(choice.form);
          }
          return apply.apply(this, args);
        });
      }
      seatScope.patch(avatar, 'SetSkin', apply => function (...args) {
        state.nativeArgs = args;
        if (current()?.skins?.[state.id]) {
          const selected = desiredSkin(this, state);
          if (selected) return state.draw(selected);
        }
        // The renderer resolves the equipped skin to its native VO during SetSkin.
        // Read that result before enabling a local animation for a newly equipped skin.
        clearPendingMask();
        state.applied = null;
        const result = apply.apply(this, args);
        const unlocked = desiredSkin(this, state);
        if (unlocked) state.draw(unlocked);
        return result;
      });
    }
    if (state.general !== general || state.id !== id) {
      const form = general.JueXingState || general.DySkinType || 1;
      Object.assign(state, { general, id, nativeArgs: [nativeId ?? 0, avatar.x, '', 0, form, false, false], applied: null });
    }
    const choice = desiredSkin(avatar, state);
    if (sameSkin(choice, state.applied)) return;
    if (choice) state.draw(choice);
    else state.restore();
  }

  if (typeof dispatcher?.event === 'function') {
    scope.patch(dispatcher, 'event', original => function (name, data, ...args) {
      const id = name === backgroundEvent && Array.isArray(data) && !data[1]
        && scene()?.wallPaper && live() && current()?.background;
      return original.call(this, name, id > 0 ? [id, ...data.slice(1)] : data, ...args);
    });
  }

  function refresh() {
    const nextSeat = selfSeat(), nextUi = nextSeat && scene()?.SelfSeatUi;
    if (seat !== nextSeat || ui !== nextUi) bindSeat(nextSeat, nextUi);
    const choices = live() ? current() : null;
    const sceneWallpaper = scene()?.wallPaper;
    const nextWallpaper = live() ? sceneWallpaper : null;
    if (nextWallpaper !== wallpaper || choices?.background !== background) {
      const previous = background;
      const previousWallpaper = wallpaper;
      wallpaper = nextWallpaper;
      background = choices?.background;
      if (background > 0) wallpaper?.SetWallPaperById?.(background);
      else if (previous > 0 && (wallpaper || previousWallpaper === sceneWallpaper)) {
        (wallpaper ?? previousWallpaper)?.OnNormalWallPaperChange?.();
      }
    }
    if (!ui || !seatScope) return;
    if (bubble && bubble.local !== choices?.bubble) restoreBubble();
    if (choices?.face !== cardFace || choices?.back !== cardBack) {
      cardFace = choices?.face;
      cardBack = choices?.back;
      refreshCards(ui, seat);
    }
    if (choices?.skins || choices?.unlockDynamic || avatars.size) {
      updateAvatar(ui.SeatAvatar ?? ui.seatAvatar, seat.General, seat.GeneralId, seat.SkinItemID);
      updateAvatar(ui.seatAvatarFu, seat.General2, seat.General2Id, seat.SkinItem2ID);
    }
  }

  runtime.cleanup(() => {
    scope.dispose();
    seatScope?.dispose();
    restoreBubble();
    if (background > 0) wallpaper?.OnNormalWallPaperChange?.();
  });
  return refresh;
}
