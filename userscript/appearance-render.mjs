import { ResourceScope } from '@toolbox/src/core/resources.js';
import { withVisualValues } from '@toolbox/src/plugins/skins/local-presentation.js';
import { bindSkinEffects, skinValues } from './skin-effects.mjs';
import { createFormState, formCount } from './skin-forms.mjs';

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

export function bindSkinVoices(scope, seat, getSkins) {
  const choiceFor = (general, skins) => general && !general.IsShibing && skins?.[general.CardId];

  for (const method of ['PlaySkillSound', 'PlaySkillHurtSound']) {
    if (typeof seat[method] !== 'function') continue;
    scope.patch(seat, method, original => function (...args) {
      const play = () => original.apply(this, args);
      const skins = this === seat && args[0]?.IsGeneral && getSkins();
      if (!skins) return play();
      const local = [seat.General, seat.General2].filter(general => choiceFor(general, skins));
      if (!local.length) return play();
      const values = local.flatMap(general => skinValues(seat, general, choiceFor(general, skins)));
      const findOwner = seat.GetSkillFromWhichGeneral;
      const skill = args[0];
      const exact = seat.GetGeneralBySkillIdOnlyId;
      // Derived skills can match HasSkill (IsThis) but miss HasSkillOnlyId.
      // The native SoundGeneralID and SoundSkinID both use the strict lookup.
      const direct = exact?.call(seat, skill.ID);
      const owner = direct ?? findOwner?.call(seat, skill.ID)
        ?? seat.GetGeneralBySkillId?.(skill.ID);
      if (local.includes(owner)) {
        const choice = choiceFor(owner, skins);
        if (!direct && typeof exact === 'function') {
          values.push([seat, { GetGeneralBySkillIdOnlyId(id, ...rest) {
            return id === skill.ID ? owner : exact.call(this, id, ...rest);
          } }]);
        }
        if (typeof skill.SoundSkinID === 'function') {
          const nativeSkin = skill.SoundSkinID;
          values.push([skill, { SoundSkinID(target, ...rest) {
            return target === seat ? choice.id : nativeSkin.call(this, target, ...rest);
          } }]);
        }
      }
      if (method === 'PlaySkillSound' && typeof findOwner === 'function') {
        // The native mixer would otherwise randomly substitute equipped voice lines.
        values.push([seat, { GetSkillFromWhichGeneral(...ownerArgs) {
          if (ownerArgs[0] === skill.ID && local.includes(owner)) return null;
          const resolved = findOwner.apply(this, ownerArgs);
          return local.includes(resolved) ? null : resolved;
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
      return choice ? withVisualValues([...skinValues(seat, general, choice), [seat, { IsSelf: false }]], play) : play();
    });
  }
}

export function installAppearanceRenderer(runtime, game, current) {
  const scope = new ResourceScope();
  const dispatcher = runtime.dispatcher;
  let seatScope, seat, ui, wallpaper, background, bubble, cardFace, cardBack, transition;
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
    const applied = deputy => {
      if (selfSeat() !== target || !targetUi || targetUi.destroyed) return;
      const avatar = deputy ? targetUi.seatAvatarFu : targetUi.SeatAvatar ?? targetUi.seatAvatar;
      const state = avatars.get(avatar);
      const general = deputy ? target.General2 : target.General;
      if (!general || general.IsShibing || state?.general !== general || avatar.destroyed
          || avatar.GeneralCard !== general || !state.applied) return;
      const choice = state.applied;
      const vo = avatar.skinBaseVO;
      if (choice.dynamic && (target.IsDead || avatar.isShowDyNamic === false
          || vo?.ShowFormDynamic?.(choice.form) === false)) return { ...choice, dynamic: false };
      return choice;
    };
    bindSkinVoices(seatScope, target, () => {
      const skins = selfSeat() === target && current()?.skins;
      if (!skins) return;
      const result = {};
      for (const deputy of [false, true]) {
        const id = deputy ? target.General2Id : target.GeneralId;
        if (skins[id]) result[id] = applied(deputy) ?? skins[id];
      }
      return result;
    });
    if (!ui) return;
    transition = bindSkinEffects(seatScope, ui, seat, applied, runtime.window.Laya);
    if (typeof seat.on === 'function' && typeof seat.off === 'function') {
      const use = event => {
        const skill = event?.Skill;
        if (!skill?.IsGeneral || selfSeat() !== target) return;
        const owner = target.GetGeneralBySkillIdOnlyId?.(skill.ID) ?? target.GetGeneralBySkillId?.(skill.ID);
        if (!owner) return;
        for (const state of avatars.values()) {
          if (state.general === owner && state.forms) state.forms.use(skill);
        }
      };
      seat.on('USE_SKILL', use, use);
      seatScope.add(() => target.off('USE_SKILL', use, use));
    }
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
    if (choices?.crossSkins?.[state.id]) return null;
    const selected = choices?.skins?.[state.id];
    if (selected) {
      const dynamic = selected.dynamic && (choices.unlockDynamic || selected.nativeDynamic === true
        || (selected.id === equippedId && state.general.IsDynamic));
      let form = state.selection === selected && state.forms ? state.forms.form : selected.form;
      if (avatar.skinBaseVO?.skinID === selected.id && avatar.skinBaseVO.FormCount < form) form = 1;
      return { id: selected.id, form, dynamic: !!dynamic };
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
      const cancelPendingEntry = () => {
        if (state.pending && state.pending === avatar.pendingDySkinArgs) avatar.pendingDySkinArgs = null;
        state.pending = null;
      };
      state.restore = () => {
        cancelPendingEntry();
        transition.cancel(avatar);
        state.skipChange = false;
        state.forms = state.selection = undefined;
        if (state.applied && !avatar.destroyed && avatar.GeneralCard === state.general) {
          clearPendingMask();
          state.applied = null;
          drawSkin(avatar, original, state.nativeArgs, { dynamic: state.general.IsDynamic, form: state.general.JueXingState });
        }
      };
      state.draw = choice => {
        const previous = state.applied;
        const selected = current()?.skins?.[state.id];
        const same = previous?.id === choice.id && avatar.skinBaseVO?.skinID === choice.id;
        const animate = same && previous.form !== choice.form && previous.dynamic && choice.dynamic
          && state.forms && !seat.IsDead && avatar.isShowDyNamic !== false && state.vo.IsNewSkinSystem
          && state.vo.ShowFormDynamic?.(choice.form) && avatar.skinBigSps?.SpineRole
          && typeof avatar.skinBigSps.onEventChangeState === 'function';
        // Let the current skill finish. The next refresh uses the latest form.
        if (animate && ui.playingNewSpEffect) return;
        const wait = animate && avatar.skinBigSps.SpineRole.visible !== false;
        cancelPendingEntry();
        transition.cancel(avatar);
        if (same || !choice.dynamic) clearPendingMask();
        state.skipChange = same && !!selected;
        const entry = !!selected && choice.dynamic && (!previous?.dynamic || previous.id !== choice.id);
        const args = [choice.id, state.nativeArgs[1] ?? avatar.x, '', 0, choice.form, !!wait, entry];
        const pending = avatar.pendingDySkinArgs;
        state.applied = choice;
        let result;
        const draw = () => drawSkin(avatar, original, args, choice);
        try { result = wait ? transition.start(avatar, choice, draw) : draw(); }
        catch (error) { state.applied = previous; throw error; }
        if (avatar.pendingDySkinArgs !== pending) state.pending = avatar.pendingDySkinArgs;
        const vo = avatar.skinBaseVO;
        if (state.selection !== selected || state.vo !== vo) {
          state.vo = vo;
          state.selection = selected;
          state.forms = selected && vo?.skinID === choice.id && formCount(vo) > 1
            ? createFormState(vo, choice.form) : null;
        }
        return result;
      };
      seatScope.add(state.restore);
      if (typeof avatar.loadSkinComplete === 'function') {
        seatScope.patch(avatar, 'loadSkinComplete', apply => function (...args) {
          const load = () => apply.apply(this, args);
          // The texture can finish after the transition. Skip the ordinary
          // equipment flash only for this same-skin render.
          return state.skipChange && this.skinBaseVO?.skinID === state.applied?.id && selfSeat() === seat
            ? withVisualValues([[this, { isSkipChangeEffect: true }]], load) : load();
        });
      }
      if (typeof avatar.onOpeningEndCreateDySkin === 'function') {
        seatScope.patch(avatar, 'onOpeningEndCreateDySkin', apply => function (...args) {
          const choice = state.applied;
          if (!choice || this.GeneralCard !== state.general || selfSeat() !== seat) {
            cancelPendingEntry();
            return apply.apply(this, args);
          }
          const pending = this.pendingDySkinArgs;
          if (pending && (pending[5] !== this.skinBaseVO || pending[3] !== choice.form || !choice.dynamic)) {
            this.pendingDySkinArgs = null;
          }
          return drawSkin(this, apply, args, choice);
        });
      }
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
        // Native OnChangeJueXingState re-enters SetSkin with waiting disabled.
        // Keep the real equipped skin intact for restore.
        if (state.applied && args[5] === false && args[0] === state.applied.id && args[4] === state.applied.form
            && transition.owns(this)) return drawSkin(this, apply, args, state.applied);
        const [oldId, , , , oldForm] = state.nativeArgs;
        state.nativeArgs = args;
        if (current()?.skins?.[state.id] && !current()?.crossSkins?.[state.id]) {
          const form = args[4];
          if (state.forms && oldId === args[0] && form !== oldForm && Number.isInteger(form)
              && form > 0 && form <= state.forms.count && (!oldId || oldId === state.applied?.id)) {
            state.forms.form = form;
          }
          const selected = desiredSkin(this, state);
          if (selected && sameSkin(selected, state.applied) && transition.owns(this)) return;
          if (selected) return state.draw(selected);
        }
        // The renderer resolves the equipped skin to its native VO during SetSkin.
        // Read that result before enabling a local animation for a newly equipped skin.
        clearPendingMask();
        transition.cancel(this);
        state.skipChange = false;
        state.applied = null;
        const result = apply.apply(this, args);
        const unlocked = desiredSkin(this, state);
        if (unlocked) state.draw(unlocked);
        return result;
      });
    }
    if (state.general !== general || state.id !== id) {
      transition.cancel(avatar);
      const form = general.DySkinType || general.JueXingState || 1;
      Object.assign(state, { general, id, nativeArgs: [nativeId ?? 0, avatar.x, '', 0, form, false, false],
        applied: null, forms: null, selection: undefined, skipChange: false });
    }
    state.forms?.hp(seat.Hp);
    const choice = desiredSkin(avatar, state);
    if (!sameSkin(choice, state.applied) || (choice && state.selection !== current()?.skins?.[id])) {
      if (choice) state.draw(choice);
      else state.restore();
    }
  }

  if (typeof dispatcher?.event === 'function') {
    scope.patch(dispatcher, 'event', original => function (name, data) {
      if (name !== backgroundEvent || !Array.isArray(data) || data[1]) return Reflect.apply(original, this, arguments);
      const id = scene()?.wallPaper && live() && current()?.background;
      if (id > 0) arguments[1] = [id, ...data.slice(1)];
      return Reflect.apply(original, this, arguments);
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
    if (choices?.skins || choices?.crossSkins || choices?.unlockDynamic || avatars.size) {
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
