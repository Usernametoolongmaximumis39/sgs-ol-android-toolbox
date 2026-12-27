import { createGameAdapter } from '@toolbox/src/core/game.js';
import { createBattleContribution } from '@toolbox/src/core/dev-battle-contribution.js';
import { createPluginNative } from '@toolbox/src/core/plugin-native.js';
import { nativeSeatId } from '@toolbox/src/core/seat.js';
import { Settings } from '@toolbox/src/core/storage.js';
import { createController as createLedger } from '@toolbox/src/plugins/ledger/controller.js';
import { JADE_SEAL, JADE_SHARDS } from '@toolbox/src/plugins/ledger/model.js';
import { createController as createMatches } from '@toolbox/src/plugins/appearances/controller.js';
import { fetchFile } from '@toolbox/src/plugins/poker-lobby/live/native-replay.js';
import { canRequestReplay } from '@toolbox/src/plugins/poker-lobby/live/replay-clock.js';
import { read } from '@toolbox/src/shared/safe-read.js';
import { createRecordingCloud } from './recording-cloud.mjs';
import { readyForRewards } from './lobby.mjs';
import { createContributionDialogs } from './contribution-dialogs.mjs';
import { withRemakeRoundId } from './recording-round-id.mjs';
import { createCloudFetch } from './poker-cloud/network.mjs';

const accountItems = new Map([[JADE_SEAL, '传世玉玺'], [JADE_SHARDS, '玉玺碎片'], [21356801, '绘卷毛笔'], [21337401, '秘钥']]);
const seasonalItems = new Set(['祈福灯', '如意结']);

function recordingContext(runtime, label) {
  const { window, scope } = runtime;
  const classic = createGameAdapter(window, scope, null, { watchScene: false });
  const login = () => read(() => runtime.classes.DailySignWindow.prototype.loginMgr);
  const selfSeat = () => {
    const scene = runtime.scene();
    return scene?.SelfSeatUi ?? scene?.selfSeatUI;
  };
  const game = {
    ...classic,
    getClass: name => name === 'GameContext' ? runtime.game
      : (name === 'LoginManager' && login()) || classic.getClass(name),
    getScene: runtime.scene,
    getSelfSeatUI: selfSeat,
    getSeatUIs: () => runtime.scene()?.seatContainer?.seatUIs ?? [],
    getSnapshot: () => ({ selfSeatId: nativeSeatId(selfSeat()), isReplay: classic.isReplay(runtime.scene()) }),
    getServerProxy: () => read(() => login().proxy) || classic.getServerProxy(),
  };
  let lastError = '';
  const ctx = { window, scope, game, reportError(error) {
    if (error && error !== lastError) window.console.error(`[工具箱重制版] ${label}`, error);
    lastError = error;
  } };
  ctx.native = createPluginNative(ctx);
  return ctx;
}

export function installRecordingCloud(runtime) {
  const { window, scope } = runtime;
  if (window.location.origin !== 'https://web.sanguosha.com') return null;
  return createRecordingCloud(window, scope, recordingAccount(runtime));
}

export const recordingAccount = runtime => recordingContext(runtime, '云同步').native.account;

export function installLedgerRecorder(runtime, cloud, store) {
  const ctx = recordingContext(runtime, '账本记录');
  ctx.settings = new Settings(runtime.window.localStorage, 'sgsol-toolbox:remake-test:ledger:');
  ctx.devLedgerSync = cloud?.ledger;
  const goodsManager = () => ctx.native.manager('GameGoodsManager', 'DbsCcMovegoodsRep',
    value => typeof value?.GetGoodsByBaseID === 'function');
  const getConfigData = ctx.game.getConfigData;
  let signature = '', fallbackConfig;
  ctx.game.getConfigData = name => {
    const config = getConfigData(name);
    if (config || name !== 'sys_gs_dbs_fs_goodsbaseinfo') return config;
    const manager = goodsManager();
    const rows = new Map([...accountItems].map(([ID, name]) => [ID, { ID, name }]));
    for (const item of read(() => manager.goodsList) || []) {
      const ID = Number(item?.BaseID), info = item?.baseInfo;
      if (!Number.isSafeInteger(ID) || ID < 1 || !info || !rows.has(ID) && !seasonalItems.has(info.name)) continue;
      rows.set(ID, { ID, name: info.name || rows.get(ID)?.name, PicID: info.PicID });
    }
    const goods = [...rows.values()], next = JSON.stringify(goods);
    if (signature !== next) {
      signature = next;
      fallbackConfig = { root: { goodslist: { goods } } };
    }
    return fallbackConfig;
  };
  return createLedger(ctx, {
    store,
    refreshCachedConfig: true,
    database: 'sgs-toolbox-remake-ledger-v1',
    getItemName: id => read(() => goodsManager().GetGoodsByBaseID(id).baseInfo.name),
  });
}

function createRecordedNameIndex(runtime) {
  const known = new Map();
  let lastRecords, lastMatches, unresolved = [], names = {}, retryAt = 0;
  return (records, matches) => {
    if (lastRecords !== records || lastMatches !== matches) {
      lastRecords = records;
      lastMatches = matches;
      const ids = new Set();
      for (const rows of [records, matches]) {
        for (const row of rows) for (const id of row.general) ids.add(id);
      }
      names = {};
      unresolved = [];
      for (const id of ids) {
        if (known.has(id)) names[id] = known.get(id);
        else unresolved.push(id);
      }
      retryAt = 0;
    }
    if (!unresolved.length || Date.now() < retryAt) return names;
    retryAt = Date.now() + 5000;
    const catalogue = runtime.classes.GeneralCard;
    if (typeof catalogue?.GetInstance !== 'function') return names;

    let updated = names;
    unresolved = unresolved.filter(id => {
      // Use the native config lookup without caching a playable card or initializing its skills.
      const card = read(() => catalogue.GetInstance(id, false, null, false));
      const name = typeof card?.CardName === 'string' && card.CardName.trim();
      if (!name) return true;
      const prefix = typeof card.TrueSpecifyName === 'string' && card.TrueSpecifyName.trim();
      const full = prefix && !name.startsWith(prefix) ? prefix + name : name;
      known.set(id, full);
      if (updated === names) updated = { ...names };
      updated[id] = full;
      return false;
    });
    names = updated;
    return names;
  };
}

export function installMatchRecorder(runtime, cloud, battleTransport, beforeDialog) {
  const ctx = recordingContext(runtime, '战绩记录');
  ctx.storage = new Settings(runtime.window.localStorage, 'sgsol-toolbox:remake-test:matches:');
  ctx.devAppearanceSync = cloud?.matches;
  const { window } = runtime;
  const fetchReplayFile = cloud?.matches?.backfillReady && canRequestReplay(window) && createCloudFetch(runtime);
  const replayContext = fetchReplayFile && { ...ctx, fetchReplayFile };
  const transport = battleTransport === undefined && window.location?.origin === 'https://web.sanguosha.com'
    ? { request: createBattleContribution(window) } : battleTransport?.(runtime);
  ctx.devBattleContribution = transport?.request;
  ctx.createContributionDeviceProof = transport?.createDeviceProof;
  if (transport?.request) ctx.native.observe = withRemakeRoundId(ctx.native.observe);
  const inLobby = () => readyForRewards(runtime);
  let dialogs, matches;
  matches = createMatches(ctx, {
    readOfficialReplay: replayContext && ((gameId, signal, current) => fetchFile(replayContext, gameId, signal, current)),
    readRecordedNames: createRecordedNameIndex(runtime),
    canQueryHistory: id => dialogs && matches.contribution.settings().choice !== 'off'
      ? inLobby() : Boolean(cloud?.managed.available(id)),
    canOfferContribution: () => dialogs?.ready(),
    onContributionInvite: () => dialogs?.open(true),
  });
  if (!matches.contribution) return matches;
  dialogs = createContributionDialogs(runtime, ctx.native.account, matches.contribution, inLobby, beforeDialog);
  return { ...matches, contributionAvailable: () => true, openContribution() {
    matches.view(); // Synchronize the account immediately, including when the native panel opens between ticks.
    dialogs.open();
  },
    openContributionLookup: transport.openLookup };
}
