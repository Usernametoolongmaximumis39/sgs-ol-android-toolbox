import { nativeSeat } from '@toolbox/src/core/seat.js';
import { withVisualValues } from '@toolbox/src/plugins/skins/local-presentation.js';

const fifth = 4; // Native grades start at zero.
const option = 'unlockFifthGradeEffects';
const debutUrl = /\/(jin|yin)longkuang\.(?:skel|sk)(?:[?#]|$)/i;
const cardLists = ['cardUis', 'additionalCardUis', 'virtualCardUis', 'virtualGeneralUis', 'pileCardUis'];

function hasRevealedGeneral(seat) {
  return [seat.General, seat.General2].some((general, position) => {
    const id = position === 0 ? seat.GeneralId : seat.General2Id;
    return general && !general.IsShibing && Number.isInteger(id) && id > 0 && id !== 65535
      && seat.IsFaceUp?.(position) !== false;
  });
}

function debutSprites(layer) {
  const effects = new Map();
  for (let i = 0; i < (layer?.numChildren ?? 0); i++) {
    const node = layer.getChildAt(i);
    const color = debutUrl.exec(node?.EffectUrl)?.[1];
    if (color) effects.set(node, color);
  }
  return effects;
}

function bindGrade(runtime, scene, ui, seat) {
  const { game } = runtime;
  const releases = [];
  const cardHooks = new Map();
  const hidden = new Set();
  const nativeDebut = ui.PlayDebutEffect;
  let gold, painted, debutGeneral;

  const current = () => runtime.enabled(option) && runtime.scene() === scene && !ui.destroyed
    && nativeSeat(ui) === seat && seat.IsSelf === true && !game.IsViewer && !game.IsViewerOrReplay?.();
  const promoted = () => current() && !game.IsXianXiaShenFen && Number.isInteger(seat.Gradation)
    && seat.Gradation >= 0 && seat.Gradation < fifth && hasRevealedGeneral(seat);
  const showGrade = play => promoted() ? withVisualValues([[seat, { Gradation: fifth }]], play) : play();

  function clearDebut() {
    if (gold && !gold.destroyed && gold.parent === ui.effectSprite) gold.destroy();
    gold = debutGeneral = null;
    for (const effect of hidden) if (!effect.destroyed && effect.parent === ui.effectSprite) effect.visible = true;
    hidden.clear();
  }

  function syncDebut() {
    const general = seat.General ?? seat.General2;
    if (!promoted() || debutGeneral && debutGeneral !== general) clearDebut();
    if (!promoted() || !ui.effectSprite || typeof nativeDebut !== 'function' || seat.IsLegalOperable !== true
        || (!game.IsCountryWar && game.IsReconnectLastGame)) return;
    const before = debutSprites(ui.effectSprite);
    if (!debutGeneral) {
      const marker = ui.lastDebutGradation;
      try {
        ui.lastDebutGradation = 0;
        showGrade(() => nativeDebut.call(ui));
      } finally {
        ui.lastDebutGradation = marker;
      }
      gold = [...debutSprites(ui.effectSprite)].find(([effect, color]) => color === 'jin' && !before.has(effect))?.[0];
      if (!gold) return;
      debutGeneral = general;
    }
    for (const effect of hidden) if (effect.destroyed || effect.parent !== ui.effectSprite) hidden.delete(effect);
    for (const [effect, color] of before) {
      if (color === 'yin' && effect.visible) {
        hidden.add(effect);
        effect.visible = false;
      }
    }
  }

  function patch(owner, name, handle) {
    return runtime.patch(owner, name, original => function (...args) {
      const play = (next = args) => Reflect.apply(original, this, next);
      return this === owner && current() ? handle(play, args) : play();
    });
  }

  releases.push(patch(ui, 'PlayDebutEffect', play => {
    const result = play();
    syncDebut();
    return result;
  }));
  releases.push(patch(ui, 'playGeneralSkillEffect', (play, args) => promoted() && args[1] === false && args[2]?.Skill === args[0]
    ? play([args[0], true, ...args.slice(2)]) : play()));
  releases.push(patch(scene.directionLineContainer, 'Show', (play, [from]) => nativeSeat(from) === seat ? showGrade(play) : play()));
  releases.push(patch(scene.stackCardContainer, 'AddCard', (play, args) => args[4] === seat ? showGrade(play) : play()));

  function syncHand() {
    const hand = ui.cardContainer;
    const cards = new Set(cardLists.flatMap(key => Array.isArray(hand?.[key]) ? hand[key] : []));
    for (const [card, release] of cardHooks) {
      if (cards.has(card) && !card.destroyed) continue;
      release();
      cardHooks.delete(card);
    }
    for (const card of cards) {
      if (!card || card.destroyed || cardHooks.has(card)) continue;
      cardHooks.set(card, patch(card, 'event', (play, [type, event]) => ui.cardContainer === hand
        && (type === 'SELECTED_CHANGED' && card.Selected || type === 'CARD_ROLL_OVER')
        && event?.CardUi === card ? showGrade(play) : play()));
    }
  }

  function paint(grade) {
    ui.countryUI?.SetGrade?.(grade);
    ui.otherTopManager?.SetGeneralGrade?.(grade);
  }
  function refresh(force = false) {
    if (promoted()) {
      syncHand();
      if (!painted || force) paint(fifth);
      painted = true;
    } else if (painted) {
      paint(seat.Gradation);
      painted = false;
    }
    syncDebut();
  }
  for (const event of ['GENERAL_GRADATION_CHANGED', 'GENERAL_CARD_CHANGED', 'GENERAL_FACEUP']) {
    releases.push(runtime.on(seat, event, () => refresh(true)));
  }

  return {
    scene, ui, seat, refresh,
    dispose() {
      for (const release of releases.reverse()) release();
      for (const release of cardHooks.values()) release();
      clearDebut();
      if (painted && !ui.destroyed && nativeSeat(ui) === seat) paint(seat.Gradation);
    },
  };
}

export function installGradeEffects(runtime) {
  const { window } = runtime;
  let binding, timer;

  function refresh() {
    const game = runtime.game;
    const scene = runtime.enabled(option) && game?.IsInGame && !game.IsViewer && !game.IsViewerOrReplay?.() ? runtime.scene() : null;
    const ui = scene?.SelfSeatUi, seat = nativeSeat(ui);
    if (binding && (binding.scene !== scene || binding.ui !== ui || binding.seat !== seat)) {
      binding.dispose();
      binding = null;
    }
    if (!binding && !ui?.destroyed && seat?.IsSelf === true) binding = bindGrade(runtime, scene, ui, seat);
    binding?.refresh();
  }

  function update() {
    if (runtime.enabled(option)) timer ??= window.setInterval(refresh, 160);
    else if (timer != null) {
      window.clearInterval(timer);
      timer = null;
    }
    refresh();
  }

  runtime.on(runtime.dispatcher, 'EXECUTE_SWITCH_SCENE', refresh);
  runtime.onSettings(key => { if (key === option) update(); });
  runtime.cleanup(() => {
    if (timer != null) window.clearInterval(timer);
    binding?.dispose();
  });
  update();
}
