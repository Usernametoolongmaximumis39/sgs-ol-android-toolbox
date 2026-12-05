import { findNativeListenerOwner } from '@toolbox/src/shared/native-manager.js';
import { read } from '@toolbox/src/shared/safe-read.js';
import { SHANHE_BATTLE_SCENE } from '@toolbox/src/shared/shanhe-scenes.js';

const chapterMusicIds = new Set([8, 9, 10]);
const chapterTracks = new Set(['bgm_huangjinzhiluan', 'bgm_zhangqiandianbing', 'bgm_dandaofuhui']);
const musicPath = /(^|\/)voice\/bgm\/([\w-]+)(\.[a-z0-9]+)([?#].*)?$/i;
const defaultTrack = 'BackGroundMusic02';

function soundSettings(scene) {
  const managers = read(() => scene.gameManager.constructor.managerList);
  if (!Array.isArray(managers)) return;
  return managers.map(manager => read(() => manager.SoundSets)).find(sets => Array.isArray(sets?.soundFileList));
}

function selectedMusic(url, settings) {
  if (!settings) return;
  const track = settings.BgMusicName;
  const selected = settings.soundFileList.includes(track) && /^[\w-]+$/.test(track) ? track : defaultTrack;
  return url.replace(musicPath, (_, slash, _cue, extension, suffix = '') => `${slash}voice/bgm/${selected}${extension}${suffix}`);
}

export function installShanheBattleMedia(runtime) {
  const { window, dispatcher } = runtime;
  const { stage, SoundManager } = window.Laya;
  const Battle = runtime.classes[SHANHE_BATTLE_SCENE];
  const isBattle = scene => !!scene && !scene.destroyed && (scene.SceneName
    ? scene.SceneName === SHANHE_BATTLE_SCENE
    : typeof Battle === 'function' && scene instanceof Battle);
  const learnedTracks = new Set(chapterTracks);
  let nativeAudio, requestingBattle, activeBattle, wallpaperTask;

  function muted(settings) {
    return settings?.MainClose || settings?.BgClose || SoundManager?.muted || SoundManager?.musicMuted;
  }

  function connectNativeAudio() {
    if (nativeAudio) return;
    const player = findNativeListenerOwner(stage, [window.Laya.Event?.CLICK ?? 'click'], caller =>
      typeof caller?.stageClickHandler === 'function' && typeof caller.constructor?.PlayActiveBGM === 'function'
      && typeof caller.constructor.PlayBgm === 'function');
    if (!player) return;
    nativeAudio = player.constructor;
    runtime.patch(nativeAudio, 'PlayActiveBGM', original => function (id, ...args) {
      const scene = requestingBattle ?? runtime.scene();
      if (isBattle(scene) && chapterMusicIds.has(id)) {
        if (muted(soundSettings(scene))) return;
        const url = read(() => this.GameBgmUrl);
        if (typeof url === 'string' && url) return this.PlayBgm(url);
      }
      return original.call(this, id, ...args);
    });
  }

  // The browser's native click-to-unlock listener can be gone when injected late.
  // Keep the original native player and arguments in that case, changing only its battle cue URL.
  runtime.patch(SoundManager, 'playMusic', original => function (url, ...args) {
    const scene = requestingBattle ?? runtime.scene();
    if (!nativeAudio && isBattle(scene) && typeof url === 'string') {
      const cue = musicPath.exec(url)?.[2]?.toLowerCase();
      if (cue && (requestingBattle || learnedTracks.has(cue))) {
        if (requestingBattle) learnedTracks.add(cue);
        const settings = soundSettings(scene);
        if (muted(settings)) return;
        url = selectedMusic(url, settings) ?? url;
      }
    }
    return original.call(this, url, ...args);
  });

  function restorePlayingMusic(scene) {
    const channel = SoundManager?._musicChannel, url = SoundManager?._bgMusic;
    const cue = typeof url === 'string' && musicPath.exec(url)?.[2]?.toLowerCase();
    const settings = soundSettings(scene);
    if (!cue || !learnedTracks.has(cue) || !channel || channel.isStopped || muted(settings)) return;
    const selected = read(() => nativeAudio?.GameBgmUrl) || selectedMusic(url, settings);
    if (!selected || selected === url) return;
    if (nativeAudio) nativeAudio.PlayBgm(selected);
    else {
      const volume = channel.volume;
      const next = SoundManager.playMusic(selected, channel.loops ?? 0, channel.completeHandler);
      if (next && Number.isFinite(volume)) next.volume = volume;
    }
  }

  function scheduleWallpaper(scene) {
    window.clearTimeout(wallpaperTask);
    wallpaperTask = window.setTimeout(() => {
      if (!isBattle(scene) || runtime.scene() !== scene) return;
      const wallpaper = scene.wallPaper;
      if (!wallpaper || wallpaper.currentWeatherWallPaper > 0) return;
      // Read the saved selection through the renderer used by the native wallpaper selector.
      // The toolbox's local appearance selection also passes through this callback.
      read(() => wallpaper.OnNormalWallPaperChange());
    }, 200);
  }

  runtime.patch(Battle?.prototype, 'createWallPaper', original => function (...args) {
    const result = original.apply(this, args);
    if (isBattle(this) && runtime.scene() === this) scheduleWallpaper(this);
    return result;
  });
  runtime.patch(Battle?.prototype, 'PlayBgm', original => function (...args) {
    const previous = requestingBattle;
    requestingBattle = this;
    try {
      connectNativeAudio();
      return original.apply(this, args);
    } finally { requestingBattle = previous; }
  });

  function syncScene() {
    connectNativeAudio();
    const current = runtime.scene();
    const scene = isBattle(current) ? current : null;
    if (scene === activeBattle) return;
    activeBattle = scene;
    window.clearTimeout(wallpaperTask);
    if (!scene) return;
    scheduleWallpaper(scene);
    restorePlayingMusic(scene);
  }

  runtime.on(dispatcher, 'EXECUTE_SWITCH_SCENE', () => {
    window.queueMicrotask(() => { if (!runtime.scope.closed) syncScene(); });
  });
  runtime.cleanup(() => window.clearTimeout(wallpaperTask));
  syncScene();
}
