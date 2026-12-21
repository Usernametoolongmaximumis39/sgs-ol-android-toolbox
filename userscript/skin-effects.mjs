import { withVisualValues } from '@toolbox/src/plugins/skins/local-presentation.js';

const transition = 4;

export function skinValues(seat, general, { id, form, dynamic }) {
  const slot = general === seat.General2
    ? { Skin2ID: id, SkinItem2ID: id, DySkinType2: form }
    : { SkinID: id, SkinItemID: id, DySkinType: form };
  return [[seat, slot], [general, {
    SkinId: id, skinId: id, SkinItemId: id, DySkinType: form, JueXingState: form, jueXingState: form,
    IsDynamic: dynamic,
  }]];
}

// The mobile client checks the seat again for each card, skill and delayed
// animation label. Never persist a local skin on the game model.
export function bindSkinEffects(scope, ui, seat, applied, laya) {
  const effects = new WeakMap();
  let active, pending;
  function finish(change) {
    if (!change || pending !== change || change.done) return;
    change.done = true;
    const { avatar, source } = change;
    if (avatar.destroyed || source.destroyed || avatar.skinBigSps !== source) return;
    // Complete only this portrait's native wait, without broadcasting to
    // every seat that happens to be changing a skin.
    source.onEventChangeState();
  }
  function clip(change, effect) {
    const { avatar } = change;
    const rect = avatar.scrollRect ?? avatar;
    if (!laya?.Sprite || !laya.Rectangle || !(rect.width > 0 && rect.height > 0)) return;
    // Seat effects start in the scene layer at double scale. Use portrait
    // coordinates, preserving the native facing and the deputy's crop.
    const layer = change.layer = new laya.Sprite();
    layer.mouseEnabled = false;
    layer.zOrder = (avatar.spineMaskWrapper?.zOrder ?? 0) + 1;
    layer.pos(avatar.scrollRect?.x ?? 0, avatar.scrollRect?.y ?? 0);
    layer.scrollRect = new laya.Rectangle(0, 0, rect.width, rect.height);
    avatar.addChild(layer);
    layer.addChild(effect);
    effect.pos(rect.width / 2, rect.height / 2);
    effect.scale(effect.scaleX < 0 ? -1 : 1, 1);
  }
  function release(change) {
    if (pending === change) pending = null;
    change.clearTimeout?.();
    if (change.layer && !change.layer.destroyed) change.layer.destroy(false);
  }
  function stop(change) {
    try {
      if (change.effect && ui.playingNewSpEffect === change.effect && !ui.destroyed) {
        ui.interruptPlayingNewSpEffect?.(false);
      }
    } finally { release(change); }
  }
  function patch(key, run) {
    if (typeof ui[key] !== 'function') return;
    scope.patch(ui, key, original => function (...args) {
      const play = () => original.apply(this, args);
      if (this !== ui || ui.destroyed || !seat.General) return play();
      return run(play, args);
    });
  }
  function present(play, primary, secondary) {
    const values = [];
    if (primary) values.push(...skinValues(seat, seat.General, primary));
    if (secondary && seat.General2) values.push(...skinValues(seat, seat.General2, secondary));
    if (!values.length) return play();
    const previous = active;
    active = primary;
    try { return withVisualValues(values, play); }
    finally { active = previous; }
  }
  for (const key of ['doPlaySkinRoundEffect', 'playSkinRoundEffect', 'skinHasXDJXSkill']) {
    patch(key, play => present(play, applied(false), applied(true)));
  }
  patch('playUseCardTypeAni', play => present(play, applied(false)));
  patch('playGeneralSpEffect', (play, [, skill]) => {
    const deputy = applied(true);
    // Even when the deputy owns the skill, mobile checks the main avatar's
    // dynamic flag and reads the main slot again to start the spine.
    if (deputy && skill && seat.GetGeneralBySkillId?.(skill.ID) === seat.General2) {
      return present(play, deputy, deputy);
    }
    return present(play, applied(false), deputy);
  });
  patch('onPlayNewSpEffect', (play, [type]) => {
    const change = type === transition ? pending : null;
    const choice = change?.choice ?? active ?? applied(false);
    if (!choice) return play();
    const before = ui.playingNewSpEffect;
    const result = active === choice ? play() : present(play, choice);
    const effect = ui.playingNewSpEffect;
    if (effect && effect !== before) {
      effects.set(effect, { choice, change });
      if (change) {
        change.effect = effect;
        clip(change, effect);
        // A stalled asset load may deliver neither a label nor STOPPED.
        const timer = setTimeout(() => {
          if (pending !== change) return;
          finish(change);
          stop(change);
        }, 6000);
        change.clearTimeout = scope.add(() => clearTimeout(timer));
      }
    }
    return result;
  });
  for (const key of ['aniEventNew', 'onLoadSpineComplete', 'aniNewcallBack', 'interruptPlayingNewSpEffect']) {
    patch(key, (play, args) => {
      const record = effects.get(ui.playingNewSpEffect);
      if (!record) return play();
      const { choice, change } = record;
      const label = key === 'aniEventNew' && args[2]?.name;
      if (change) {
        if (key === 'onLoadSpineComplete' || label === 'quanping') return;
        if (label === 'Ahide') {
          if (!change.done && change.source.SpineRole) change.source.SpineRole.visible = false;
          return;
        }
        if (label === 'Bshow') return finish(change);
        if (key === 'aniNewcallBack' || key === 'interruptPlayingNewSpEffect') {
          // Also settle a missing Bshow, a failed load or an interruption.
          finish(change);
          try { return present(play, choice); }
          finally { release(change); }
        }
      }
      const vo = ui.playingSkinVo;
      if (label === 'Skill' && choice.form > 1 && vo?.skinID === choice.id) {
        // Mobile formats a {0} template for the second hit. Its default
        // callback hardcodes form one, even after playing another form.
        const url = vo.DynamicSkinBigSkeletonUrlNew;
        if (typeof url === 'function') return present(() => withVisualValues([[vo, {
          DynamicSkinBigSkeletonUrlNew: (_, ...rest) => url.call(vo, choice.form, ...rest),
        }]], play), choice);
      }
      return present(play, choice);
    });
  }
  return {
    owns: avatar => pending?.avatar === avatar,
    start(avatar, choice, draw) {
      const change = pending = { avatar, choice, source: avatar.skinBigSps };
      try {
        // SetSkin checks the old spine and requests the transition itself.
        const result = draw();
        if (!change.effect) finish(change);
        return result;
      } catch (error) {
        change.done = true;
        stop(change);
        throw error;
      } finally {
        if (!change.effect) release(change);
      }
    },
    cancel(avatar) {
      if (pending?.avatar !== avatar) return;
      const change = pending;
      change.done = true;
      stop(change);
    },
  };
}
