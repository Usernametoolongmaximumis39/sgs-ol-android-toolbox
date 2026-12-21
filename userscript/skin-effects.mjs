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
export function bindSkinEffects(scope, ui, seat, applied) {
  const effects = new WeakMap();
  let active;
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
    const choice = active ?? applied(false);
    if (!choice) return play();
    const before = ui.playingNewSpEffect;
    const result = active ? play() : present(play, choice);
    const effect = ui.playingNewSpEffect;
    if (effect && effect !== before) effects.set(effect, { choice, type });
    return result;
  });
  for (const key of ['aniEventNew', 'onLoadSpineComplete', 'aniNewcallBack', 'interruptPlayingNewSpEffect']) {
    patch(key, (play, args) => {
      const record = effects.get(ui.playingNewSpEffect);
      if (!record) return play();
      const { choice, type } = record;
      const label = key === 'aniEventNew' && args[2]?.name;
      // Local changes already drew the destination. Native transition labels
      // would broadcast hide/show and completion to other seats with that skin.
      if (type === transition && (key === 'onLoadSpineComplete' || label === 'Ahide' || label === 'Bshow')) return;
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
  return choice => {
    if (choice.dynamic && !seat.IsDead && !ui.playingNewSpEffect) {
      present(() => ui.onPlayNewSpEffect?.(transition), choice);
    }
  };
}
