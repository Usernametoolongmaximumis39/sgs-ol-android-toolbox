import { createEffectController } from '@toolbox/src/plugins/effects/native.js';

// Battle keys stay off the lobby controller so splash/broadcast keep their remake adapters.
export const BATTLE_EFFECT_MAP = Object.freeze({
  blockBattleEffects: ['sha', 'shan', 'trick', 'equip', 'heal', 'skill', 'kill', 'selection'],
  blockSkinEffects: ['selfSkin', 'otherSkin'],
  blockHitEffects: ['shake', 'tianshu'],
});

const BATTLE_KEYS = new Set(['blockBattleEffects', 'blockSkinEffects', 'blockHitEffects']);

function createEffectsGame(runtime) {
  const classic = runtime.adapter;
  return {
    getScene: runtime.scene,
    getDispatcher: () => runtime.dispatcher,
    getServerProxy: () => runtime.fallbackServerProxy?.() || classic.getServerProxy(),
    getClass: name => runtime.classes?.[name] || classic.getClass(name),
    getSeatUIs: () => classic.getSeatUIs?.() || runtime.scene()?.seatContainer?.seatUIs || [],
  };
}

function flagsFromSettings(runtime) {
  const flags = {};
  for (const [setting, keys] of Object.entries(BATTLE_EFFECT_MAP)) {
    const on = runtime.enabled(setting);
    for (const key of keys) flags[key] = on;
  }
  return flags;
}

export function installBattleEffects(runtime) {
  const controller = createEffectController({
    window: runtime.window,
    scope: runtime.scope,
    game: createEffectsGame(runtime),
    settings: {
      get: (key, fallback = false) => flagsFromSettings(runtime)[key] ?? fallback,
      set() {},
    },
  });
  runtime.onSettings(key => {
    if (BATTLE_KEYS.has(key)) controller.setMany(flagsFromSettings(runtime));
  });
  return controller;
}
