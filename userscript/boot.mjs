import { installCards } from './cards.mjs';
import { installEdict } from './edict.mjs';
import { installPoker } from './poker.mjs';
import { installPokerCloud } from './poker-cloud/controller.mjs';
import { installPeixiu } from './peixiu.mjs';
import { installHeroAssist } from './hero-assist.mjs';
import { installLedgerRecorder, installMatchRecorder, installRecordingCloud } from './recording.mjs';
import { installLobby, readyForRewards } from './lobby.mjs';
import { installShanhe } from './shanhe.mjs';
import { installLegacyCards } from './legacy-cards.mjs';
import { installAppearance } from './appearance.mjs';
import { installGradeEffects } from './grade-effects.mjs';
import { installBattleEffects } from './effects.mjs';
import { createRuntime, createSettings, gameReady } from './runtime.mjs';

const modules = [
  ['卡牌', installCards], ['三国斗地主', installPoker], ['大厅', installRemakeLobby], ['山河图', installShanhe],
  ['裴秀辅助', installPeixiu], ['武将辅助', installHeroAssist], ['对局特效', installBattleEffects],
  ['云端玄算', installPokerCloud], ['云同步'], ['账本记录', installLedgerRecorder], ['战绩记录'],
];

function installRemakeLobby(runtime) {
  const lobby = installLobby(runtime);
  installEdict(runtime);
  installGradeEffects(runtime);
  const inLobby = () => readyForRewards(runtime);
  return {
    rewards: lobby.rewardControls,
    legacyCards: installLegacyCards(runtime, lobby.game, inLobby),
    appearance: installAppearance(runtime, lobby.game, inLobby),
  };
}

export function boot(window, { mountPanel, panelReady, ledgerStore, battleTransport,
  installCloud = installRecordingCloud, ready = gameReady, earlyPanel = false }) {
  if (window.SgsRemakeToolboxTest) return;
  const settings = createSettings(window);
  const active = new Map();
  const errors = {};
  let panel, lobbyControls, cloud, ledger, matches, cards, pokerCloud;
  let initialized = false;
  let stopped = false;
  let waiting = 0;
  const services = () => ({ ...lobbyControls, cloud, ledger, matches, pokerCloud });
  function tick() {
    if (stopped) return;
    if (!panel && earlyPanel && panelReady()) panel = mountPanel(window, settings, services());
    if (!initialized && ready(window)) {
      initialized = true;
      for (const [name, install] of modules) {
        if (name === '云同步' && !installCloud) continue;
        let runtime;
        try {
          runtime = createRuntime(window, settings);
          const installation = name === '战绩记录'
            ? installMatchRecorder(runtime, cloud, battleTransport, invitation => {
              panel?.close?.();
              if (!invitation) return () => panel?.open?.();
            })
            : (install ?? installCloud)(runtime, name === '裴秀辅助' ? cards : cloud, ledgerStore);
          if (typeof installation === 'function') runtime.cleanup(installation);
          if (name === '卡牌') cards = installation;
          if (name === '云端玄算') pokerCloud = installation;
          if (name === '大厅') lobbyControls = installation;
          if (name === '云同步') cloud = installation;
          if (name === '账本记录') ledger = installation;
          if (name === '战绩记录') matches = installation;
          active.set(name, runtime);
        } catch (error) {
          for (const cleanupError of (runtime?.dispose() ?? [])) window.console.error('[工具箱重制版] 清理失败', cleanupError);
          errors[name] = String(error?.message ?? error);
          window.console.error(`[工具箱重制版] ${name}初始化失败`, error);
        }
      }
      panel?.updateServices?.(services());
      if (panel && Object.keys(errors).length) panel.status(`${Object.keys(errors).join('、')}初始化失败`);
    }
    if (!panel && initialized && panelReady()) {
      panel = mountPanel(window, settings, services());
      if (Object.keys(errors).length) panel.status(`${Object.keys(errors).join('、')}初始化失败`);
    }
    if (panel && initialized && waiting) {
      window.clearInterval(waiting);
      waiting = 0;
    }
  }
  const api = {
    set: settings.set,
    snapshot: () => ({ mounted: [...active.keys()], errors: { ...errors }, settings: settings.snapshot() }),
    dispose() {
      if (stopped) return;
      stopped = true;
      window.clearInterval(waiting);
      window.document?.removeEventListener?.('DOMContentLoaded', tick);
      for (const runtime of [...active.values()].reverse()) {
        for (const error of runtime.dispose()) window.console.error('[工具箱重制版] 清理失败', error);
      }
      active.clear();
      panel?.dispose();
      if (window.SgsRemakeToolboxTest === api) delete window.SgsRemakeToolboxTest;
    },
  };
  window.SgsRemakeToolboxTest = api;
  waiting = window.setInterval(tick, 150);
  window.document?.addEventListener?.('DOMContentLoaded', tick, { once: true });
  tick();
}
