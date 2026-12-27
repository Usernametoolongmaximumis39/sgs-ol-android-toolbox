import { read, field, generalNames } from '../../shared/info-runtime.js';
import { BACKUP_RESTORED, SYNC_HISTORY_UPDATED } from '../../shared/sync-paths.js';
import { modeId, ids, capture } from './model.js';
import { nativeModeEvidence, needsModeReview, reviewModeEvidence } from './mode-evidence.js';
import { eligibleMode, nativeSide, projectSettlement, rankedPosition, retainedScope } from './battle.js';
import { sideOf, knownSides } from './groups.js';
import { RANKED_DETAIL_EVENT, RANKED_HISTORY_TAB, gameId, projectHistory, projectRankedDetail, mergeHistory, officialHistoryRow } from './history.js';
import { exchangeSyncMatches, mergeSyncMatches } from './match-sync.js';
import { backfillTarget, firstRecordTime } from './backfill.js';
import { readAppearanceReplay } from './replay.js';
import { createContribution } from './contribution.js';
import { recordManager } from '../poker-lobby/live/native-replay.js';
import { replayWait } from '../poker-lobby/live/replay-clock.js';
export const RECORD_LIMIT = 10000;
export const BACKUP_FORMAT = 'sgs-toolbox-appearances-v1';
const HISTORY_MODES = [26, 35, 44];
const BACKFILL_SCAN_INTERVAL = 10 * 60000;
const REPLAY_INTERVAL = 5000;
export function createController(ctx, { onContributionInvite, canOfferContribution = () => true,
  recordOnly = false, canQueryHistory = () => true, readRecordedNames, readOfficialReplay } = {}) {
  let who = { id: '' }, records = [], matches = [], startedAt = null, gaps = 0, draft = null, active = null;
  let error = '', names = {}, loading = false, storageBlocked = false, saveFailed = false, reviewing = false, reviewFailed = false, epoch = 0;
  let discardedBaisheng = 0, tableEvidence = null, inTraining = false, restoring = false, pending = null, lastSaved = null;
  let joinedSeat = null, firstSeat = null, opening = null;
  let captureNotice = '', captureDetail = '', historyRequest = null, historyStatus = '', historyAccount = '', historyLastAt = 0;
  let rankedHistory = null;
  const contribution = !recordOnly && typeof ctx.devBattleContribution === 'function' ? createContribution(ctx) : null;
  let contributionSettled = false, contributionLobbyUntil = 0;
  let rosterSelections = new Map(), rosterOpen = false;
  const transport = recordOnly ? null : ctx.devAppearanceSync;
  const canSyncMatches = typeof transport === 'function' && typeof transport.available === 'function';
  const bindingKey = () => canSyncMatches && transport.available(who.id) ? transport.cacheKey?.(who.id) ?? who.id : null;
  let matchBinding = null;
  let syncRequested = false, syncQuiet = false, syncWork = null, syncVisible = false, syncStatus = '';
  let cloudRound, replaySynced, replayWork, nextReplayAt = 0, nextReplayScan = 0;
  const replayQueue = new Map();
  const replayCloud = () => matchBinding && readOfficialReplay && transport?.backfillReady?.(who.id);
  let namesError = '';
  const listeners = new Set(), notify = () => { ctx.reportError?.(error || namesError); for (const fn of [...listeners]) fn(); };
  let namesReady = false, nameAttempts = 0, nextNamesAt = 0;
  const fail = e => { error = String(e?.stack || e); notify(); };
  function validateRows(rows, battle = false) {
    if (!Array.isArray(rows) || rows.length > RECORD_LIMIT) throw new Error('本机记录格式或数量不支持，未覆盖原数据');
    const seen = new Set();
    return rows.map(row => {
      const general = ids(row.general), selected = battle ? undefined : row.selected === null ? null : ids(row.selected);
      if (typeof row.id !== 'string' || !row.id || seen.has(row.id) || !modeId(row.mode) || !general.length || !Number.isFinite(row.time)
        || selected?.some(id => !general.includes(id)) || (battle && ![0, 1, 255, null].includes(row.result))) throw new Error('本机记录格式无效，未覆盖原数据');
      // Drop the retired flag while keeping other fields from version 1 backups.
      const { isAiMatch, ...current } = row;
      seen.add(row.id); return { ...current, mode: modeId(row.mode), general, ...(battle ? {} : { selected }) };
    });
  }
  function sync() {
    const next = ctx.native.account(); if (next.id === who.id) return;
    contribution?.update(next.id, []);
    contributionSettled = false; contributionLobbyUntil = 0;
    resetMatchSync();
    captureNotice = captureDetail = '';
    historyRequest = rankedHistory = null; historyStatus = ''; historyAccount = ''; historyLastAt = 0;
    who = next; reset(); pending = lastSaved = null; tableEvidence = null; inTraining = false; epoch++;
    joinedSeat = firstSeat = opening = null;
    error = ''; loading = storageBlocked = saveFailed = reviewing = reviewFailed = restoring = false;
    namesReady = false; nameAttempts = 0; nextNamesAt = 0; namesError = '';
    records = []; matches = []; startedAt = null; gaps = discardedBaisheng = 0;
    const stored = who.id ? ctx.storage.get(`account:${who.id}:records-v1`, null) : null;
    if (stored) try {
      if (stored.schema !== 1) throw new Error('本机记录版本不支持，未覆盖原数据');
      records = validateRows(stored.records); matches = validateRows(stored.matches || [], true);
      startedAt = stored.startedAt; gaps = stored.gaps || 0; discardedBaisheng = stored.discardedBaisheng || 0;
      const cleaned=knownSides(records,matches);
      const changed = JSON.stringify(cleaned) !== JSON.stringify({ records: stored.records, matches: stored.matches || [] });
      records=cleaned.records;matches=cleaned.matches;
      if(changed && !save())pending=cleaned;
    } catch (e) { records = []; matches = []; storageBlocked = true; error = String(e.message); }
    if (!storageBlocked && records.some(needsModeReview)) void repair(who.id, epoch);
    matchBinding = bindingKey();
    syncRequested = Boolean(who.id && matchBinding);
    notify();
  }
  function save(nextRecords = records, nextMatches = matches, quiet = false) {
    if (!who.id || ctx.scope.signal.aborted || storageBlocked) return false;
    try { ctx.storage.set(`account:${who.id}:records-v1`, { schema: 1, startedAt: startedAt || Date.now(), gaps, discardedBaisheng, records: nextRecords, matches: nextMatches }); saveFailed = false; return true; }
    catch (e) { if (!quiet) { saveFailed = true; fail(e); } return false; }
  }
  function resetMatchSync() {
    syncWork?.abort();
    syncWork = null;
    syncRequested = false;
    syncQuiet = syncVisible = false;
    syncStatus = '';
    cloudRound = replaySynced = null;
    replayWork?.abort();
    replayWork = null;
    replayQueue.clear();
    if (historyRequest?.silent) historyRequest = null;
    nextReplayAt = nextReplayScan = 0;
  }
  function checkMatchBinding() {
    const next = bindingKey();
    if (next === matchBinding) return;
    resetMatchSync();
    matchBinding = next;
    syncRequested = Boolean(next);
    notify();
  }
  async function syncMatches(uploadOnly = false) {
    if ((!uploadOnly && !syncRequested) || syncWork || !who.id || active || draft || storageBlocked || saveFailed
      || restoring || reviewing || ctx.scope.signal.aborted) return;
    const binding = bindingKey();
    if (!binding) return;
    const request = new AbortController(), expected = who.id, round = replayCloud(), quiet = !uploadOnly && syncQuiet;
    syncWork = request;
    if (!uploadOnly) {
      replaySynced = null;
      syncRequested = syncQuiet = false;
    }
    syncVisible = !quiet;
    if (!quiet) { syncStatus = '正在同步已核实记录…'; notify(); }
    const timer = setTimeout(() => request.abort(), 15000);
    const cancelTimer = ctx.scope.add(() => clearTimeout(timer));
    const current = () => syncWork === request && !ctx.scope.signal.aborted && ctx.native.account().id === expected && bindingKey() === binding;
    try {
      const exchange = uploadOnly ? (...args) => transport(...args, { uploadOnly: true }) : transport;
      const incoming = await exchangeSyncMatches(exchange, expected, records, matches, request.signal, names);
      if (!current()) return;
      if (request.signal.aborted) throw new Error('云同步超时');
      if (uploadOnly) { syncStatus = '已核实战绩上传完成'; return true; }
      if (active || draft || storageBlocked || saveFailed || restoring || reviewing) {
        if (!syncRequested) { syncRequested = true; syncQuiet = quiet; }
        if (!quiet) syncStatus = '将在赛后或本机记录可用时同步';
        return;
      }
      const { addedMatches, addedFrames, skipped } = mergeSyncMatches(records, matches, incoming);
      if (addedMatches.length || addedFrames.length) {
        const nextRecords = [...records, ...addedFrames], nextMatches = [...matches, ...addedMatches];
        if (!save(nextRecords, nextMatches, quiet)) { if (!quiet) syncStatus = '同步记录保存失败'; return; }
        records = nextRecords;
        matches = nextMatches;
      }
      if (!quiet) syncStatus = `云同步完成 · 新增 ${addedMatches.length} 局${addedFrames.length ? ` · 补齐 ${addedFrames.length} 条出框` : ''}${skipped ? ` · ${skipped} 局暂未合并` : ''}`;
      if (round && replayCloud() === round) replaySynced = round;
    } catch (error) {
      if (current() && !quiet) syncStatus = '云同步失败，请重试';
      if (uploadOnly) throw error;
    } finally {
      cancelTimer();
      if (syncWork === request) { syncWork = null; syncVisible = false; notify(); }
    }
  }
  function requestMatchSync() {
    if (!canSyncMatches || !who.id) return;
    checkMatchBinding();
    if (!matchBinding) return;
    syncRequested = true;
    syncQuiet = false;
    if (!syncWork && (active || draft || storageBlocked || saveFailed || restoring || reviewing)) {
      syncStatus = '将在赛后或本机记录可用时同步';
      notify();
    }
    void syncMatches();
  }
  async function repair(expected, generation) {
    reviewing = true; reviewFailed = false; const original = records;
    try {
      const checked = await reviewModeEvidence(original, expected, { crypto: ctx.window.crypto?.subtle ? ctx.window.crypto : globalThis.crypto, signal: ctx.scope.signal });
      if (ctx.scope.signal.aborted || ctx.native.account().id !== expected || generation !== epoch) return;
      const retained = new Set(checked), removed = new Set(original.filter(r => !retained.has(r)));
      if (removed.size) { records = records.filter(r => !removed.has(r)); discardedBaisheng = Math.max(discardedBaisheng, removed.size); save(); }
    } catch (e) { if (!ctx.scope.signal.aborted && ctx.native.account().id === expected && generation === epoch) { reviewFailed = true; fail(e); } }
    finally { if (!ctx.scope.signal.aborted && ctx.native.account().id === expected && generation === epoch) { reviewing = false; notify(); } }
  }
  const trainingRoom = () => {
    const room = ctx.native.manager('RoomControler', 'ClientTrainingRep', v => 'isTrainingGame' in v);
    return read(() => room.isTrainingGame) === true;
  };
  const mode = () => {
    const evidence = nativeModeEvidence(read(() => ctx.game.getClass('GameContext')));
    return { ...evidence, mode: eligibleMode(evidence.rawMode, evidence.rawGroup) };
  };
  const canObserve = evidence => evidence.mode || evidence.rawMode == null && evidence.rawGroup == null;
  const viewer = () => read(() => ctx.game.getClass('GameContext').IsViewerOrReplay()) === true
    || read(() => ctx.game.getSnapshot().isReplay) === true || read(() => ctx.game.getScene().IsViewer) === true;
  const validSeat = value => Number.isInteger(value) && value >= 0 && value < 8 ? value : null;
  function projectSeat() {
    const context = read(() => ctx.game.getClass('GameContext'));
    const account = ctx.native.account().id;
    const seat = account && read(() => context.GetSeatByUserId(Number(account)));
    const accountSeat = validSeat(read(() => seat.Index));
    const selfSeat = accountSeat ?? validSeat(read(() => ctx.game.getSnapshot().selfSeatId));
    return { accountSeat, selfSeat, side: nativeSide(ctx, selfSeat) };
  }
  // A match start can move the player away from the seat assigned on table entry.
  const observedSeat = data => opening ? opening.seat : data.accountSeat ?? joinedSeat ?? data.selfSeat;
  const observedSide = (data, selfSeat, gameMode) => {
    // The native first-role packet identifies the starting seat. In a two-seat
    // single-rider game the other participant is second; never add one to SeatID.
    if (gameMode === 44 && firstSeat !== null && selfSeat !== null)
      return { ...data.side, position: firstSeat === selfSeat ? 1 : 2 };
    const side = data.selfSeat === selfSeat ? data.side : nativeSide(ctx, selfSeat);
    const position = gameMode === 26 ? rankedPosition(selfSeat, firstSeat, opening?.seats) : null;
    return position === null ? side : { ...side, position };
  };
  const reset = () => { draft = active = null; rosterSelections = new Map(); rosterOpen = false; };
  function observeSelection(infos) {
    const bySeat = new Map();
    for (const { seat, id } of infos) {
      if (validSeat(seat) === null || !Number.isInteger(id) || id <= 0 || id > 0x7fffffff) continue;
      if (!bySeat.has(seat)) bySeat.set(seat, new Set());
      bySeat.get(seat).add(id);
    }
    for (const [seat, generals] of bySeat) rosterSelections.set(seat, [...generals]);
  }
  function gap(detail = {}) {
    sync();
    if (['ClientGameRecordInfoRep', RANKED_DETAIL_EVENT].includes(detail?.type)) {
      if (historyRequest?.silent) { historyRequest = null; return; }
      historyRequest = null; historyStatus = `官方战绩${detail.reason === 'projection' ? '读取' : '合并'}失败：${detail.message || '未知异常'}（${detail.type}）；请稍后刷新`; notify(); return;
    }
    const affected = Boolean(draft || active);
    // Scene/hall proxy replacement is normal when no unfinished game is tracked.
    if (!affected && detail?.reason === 'rebind') return;
    reset(); firstSeat = opening = null; gaps++;
    captureNotice = affected ? '采集中断：本局未完成部分已停止采集；已保存记录保留，可刷新补收战绩。'
      : '曾有消息未能处理；已保存记录保留。';
    captureDetail = [({rebind:'游戏连接切换',projection:'消息读取失败',consume:'消息处理失败',overflow:'消息队列超限'})[detail?.reason] || '采集消息缺口', detail?.type, detail?.message].filter(Boolean).join(' · ');
    if (who.id) save(); notify();
  }
  function commit() {
    if (!draft?.mode || !draft.general.length || storageBlocked || !who.id) return;
    if (sideOf(draft)==='unknown') return;
    if (records.length >= RECORD_LIMIT) { error = '本机出框已达10000条，已暂停追加，请先导出备份。'; notify(); return; }
    const fingerprint = JSON.stringify([draft.mode, draft.general, draft.selected, draft.position, draft.figure]);
    if (lastSaved?.fingerprint === fingerprint && draft.time - lastSaved.time < 15000) { if (active) active.frameId = lastSaved.id; draft = null; return; }
    const record = { ...draft, id: active?.id || `${draft.time}-${ctx.window.crypto?.randomUUID?.() || records.length}`, source: 'toolbox' };
    if (save([...records, record])) { records = [...records, record]; startedAt ||= record.time; lastSaved = { fingerprint, time: record.time, id: record.id }; if (active) active.frameId = record.id; draft = null; notify(); }
  }
  function updateSavedFrame(fields) {
    const frame = records.find(row => row.id === active.frameId);
    if (!frame) return;
    const updated = { ...frame, ...fields };
    if (JSON.stringify(frame) === JSON.stringify(updated)) return;
    const next = records.map(row => row === frame ? updated : row);
    if (save(next)) { records = next; notify(); }
    else pending = { records: next, matches };
  }
  function discardProvisionalFrame(game) {
    // A duplicate opening can be linked to an earlier record. Only remove a
    // frame written by the round whose mode has just been disproved.
    if (!game || game.frameId !== game.id) return;
    records = records.filter(row => row.id !== game.id);
    pending = save() ? null : { records, matches };
    notify();
  }
  function settle(data) {
    if (!active || storageBlocked || viewer()) { reset(); firstSeat = opening = null; return; }
    const game = { ...active }; let unsaved = draft;
    if (!game.mode) {
      game.mode = eligibleMode(data.rawMode, data.rawGroup);
      game.rawMode = data.rawMode; game.rawGroup = data.rawGroup; game.modeEvidence = 'native-settlement';
      if (game.mode === 44 && firstSeat !== null && game.selfSeat !== null) game.position = firstSeat === game.selfSeat ? 1 : 2;
      if (unsaved) unsaved = { ...unsaved, mode: game.mode, rawMode: game.rawMode, rawGroup: game.rawGroup,
        modeEvidence: game.modeEvidence, position: game.position ?? null };
    }
    if (game.mode === 26 && game.position == null) {
      game.position = rankedPosition(game.selfSeat, firstSeat, opening?.seats ?? game.rankSeats);
      if (unsaved) unsaved = { ...unsaved, position: game.position };
    }
    const selfSeat = observedSeat(data), selections = rosterSelections, starter = firstSeat;
    reset(); firstSeat = opening = null; lastSaved = null;
    if (!retainedScope(data)) {
      discardProvisionalFrame(game);
      return;
    }
    if (!game.mode) return;
    if (selfSeat !== game.selfSeat || selfSeat === null) return;
    if (data.rawMode != null && data.rawMode !== game.rawMode) return;
    if (data.rawGroup != null && data.rawGroup !== game.rawGroup) return;
    if (data.gameModel != null && !({ 26: [7, 14], 35: [33], 44: [37] })[game.mode]?.includes(data.gameModel)) return;
    const ownRows = data.players.filter(p => p.seat === selfSeat);
    const own = ownRows.length === 1 ? ownRows[0] : null;
    if (own?.userId != null && String(own.userId) !== who.id
      || data.players.some(p => p.seat !== selfSeat && String(p.userId) === who.id)) return;
    const sourceRecords = unsaved?.general.length && records.length < RECORD_LIMIT
      ? [...records, { ...unsaved, id: game.id, source: 'toolbox' }] : records;
    const frameId = game.frameId || (unsaved ? game.id : null);
    const nextRecords = sourceRecords
      .map(r => r.id === frameId ? { ...r, seat:game.selfSeat, position:game.position ?? null,
        figure: own?.figure ?? game.figure ?? null,
        ...(game.selected?.every(id => r.general.includes(id)) ? { selected: game.selected } : {}) } : r)
      .filter(r=>sideOf(r)!=='unknown');
    if (!game.selected?.length) return;
    if (matches.length >= RECORD_LIMIT) { error = '本机战绩已达10000条，已暂停追加，请先导出备份。'; notify(); return; }
    const result = [0, 1, 255].includes(own?.result) ? own.result : null;
    const savedFrame = records.find(r => r.id === game.frameId);
    const match = { id: savedFrame?.id ?? game.id, mode: game.mode, rawMode: game.rawMode, rawGroup: game.rawGroup, modeEvidence: game.modeEvidence,
      time: savedFrame?.time ?? game.time, endedAt: Date.now(), general: game.selected, seat: game.selfSeat, position:game.position ?? null, figure: own?.figure ?? game.figure ?? null,
      result, duration: data.duration };
    const nextMatches = sideOf(match)==='unknown'||matches.some(m => m.id === match.id) ? matches : [...matches, match];
    if (nextMatches !== matches && result !== null) contribution?.captureRoster(data.gameId, match, data.players, selections, starter);
    if (save(nextRecords, nextMatches)) {
      if (contribution && nextMatches !== matches && result !== null) contributionSettled = true;
      records = nextRecords; matches = nextMatches; pending = null;
    }
    else pending = { records: nextRecords, matches: nextMatches };
    notify();
  }
  function refreshHistory() {
    queryHistory(false);
  }
  function queryHistory(silent) {
    if (recordOnly) return;
    sync();
    if (!who.id || !canQueryHistory(who.id) || storageBlocked || saveFailed || restoring || reviewing || ctx.scope.signal.aborted) return;
    if (historyRequest || Date.now() - historyLastAt < 10000) return;
    const mgr = ctx.native.manager('UserInfoManger', 'ClientGameRecordInfoRep', m => typeof m.SendClientGameRecordInfoReq === 'function');
    if (!mgr) { historyLastAt = Date.now(); if (!silent) { historyStatus = '战绩查询暂不可用，请稍后刷新'; notify(); } return; }
    const uuid = read(() => ctx.game.getSelf().Uuid) || Number(who.id);
    const request = { account: who.id, uuid: String(uuid), modes: new Set(HISTORY_MODES), added: 0, silent };
    historyRequest = request; historyLastAt = Date.now();
    if (silent) nextReplayScan = Date.now() + BACKFILL_SCAN_INTERVAL;
    else { historyStatus = '正在补收官方七日战绩…'; notify(); }
    for (const [index, mode] of HISTORY_MODES.entries()) ctx.scope.timeout(() => {
      if (ctx.scope.signal.aborted || historyRequest !== request || ctx.native.account().id !== request.account) return;
      if (silent && !canBackfill()) { deferReplayScan(); return; }
      try {
        if (mode === 26 && typeof mgr.SendGetLastModeHighScore === 'function')
          mgr.SendGetLastModeHighScore(Number(uuid), 100, RANKED_HISTORY_TAB, false);
        else mgr.SendClientGameRecordInfoReq(Number(uuid), mode, null, 100);
      }
      catch (e) { historyRequest = null; if (!silent) { historyStatus = `战绩查询失败：${e?.message || e}`; notify(); } }
    }, index * 400);
    ctx.scope.timeout(() => {
      if (historyRequest !== request || ctx.native.account().id !== request.account) return;
      historyRequest = null;
      if (!silent) { historyStatus = `部分战绩查询超时（${[...request.modes].map(m => ({26:'排位',35:'斗地主',44:'单骑'})[m]).join('、')}），已补收 ${request.added} 局，请稍后刷新`; notify(); }
    }, 15000);
  }
  function acceptHistory(data) {
    const request = historyRequest;
    const requested = request?.account === who.id && data.account === request.uuid
      && (data.tab === 0 || data.rankedHistory) && request.modes.has(data.mode);
    const ownRanked = data.mode === 26 && data.account === String(read(() => ctx.game.getSelf().Uuid) || who.id)
      && (requested || data.rankedHistory);
    if (requested && request.silent) {
      if (!canBackfill()) { deferReplayScan(); return; }
      const now = Date.now(), first = firstRecordTime(records, matches);
      for (const row of data.rows) {
        const official = officialHistoryRow(row, data.mode, now);
        if (official?.time > first) replayQueue.set(official.gameId, official);
      }
      request.modes.delete(data.mode);
      if (!request.modes.size) historyRequest = null;
      return;
    }
    if (!requested && !ownRanked) return;
    if (storageBlocked || saveFailed || restoring || reviewing) {
      if (requested) { historyRequest = null; historyStatus = '本机记录忙或保存异常，请处理后刷新'; notify(); }
      return;
    }
    if (ownRanked && data.rows.length) rankedHistory = data;
    const added = saveHistory(data);
    if (added === null) return;
    if (!requested) {
      if (added) { historyStatus = `已补收 ${added} 局战绩`; notify(); }
      return;
    }
    request.added += added; request.modes.delete(data.mode);
    if (!request.modes.size) {
      historyRequest = null;
      historyStatus = request.added ? `已补收 ${request.added} 局战绩` : '战绩核对完成，本次没有新增';
    }
    notify();
  }
  function canBackfill() {
    if (!replaySynced || replayCloud() !== replaySynced || syncRequested || syncWork || !who.id
      || ctx.native.account().id !== who.id || ctx.scope.signal.aborted || active || draft || restoring
      || reviewing || reviewFailed || storageBlocked || saveFailed) return false;
    const game = read(() => ctx.game.getClass('GameContext'));
    const inGame = read(() => game.IsInGame) ?? read(() => ctx.game.getSnapshot().inGame);
    const watching = read(() => game.IsViewerOrReplay()) ?? viewer();
    return inGame !== true && !watching;
  }
  function deferReplayScan() {
    if (historyRequest?.silent) { historyRequest = null; nextReplayScan = 0; }
  }
  async function backfillOne(official) {
    const job = replayWork = new AbortController(), expected = who.id, round = replaySynced;
    const timer = setTimeout(() => job.abort(), 25000);
    const eligible = () => replayWork === job && who.id === expected
      && replaySynced === round && canBackfill();
    const current = () => !job.signal.aborted && eligible();
    let attempted = false;
    try {
      const bytes = await readOfficialReplay(official.gameId, job.signal, current);
      if (!bytes || !current()) return;
      attempted = true;
      const opening = await readAppearanceReplay(bytes, expected, official, job.signal);
      if (!opening || !current()) return;
      const target = backfillTarget(official, records, matches, RECORD_LIMIT);
      if (!target || target.existing && sideOf(target.existing) !== sideOf(opening)) return;
      const { id, existing } = target, time = existing?.time ?? official.time;
      const { seat, figure, position } = opening;
      const match = { ...official, id, time, seat, figure, position, source: 'official-history', modeEvidence: 'official-history' };
      const frame = { ...opening, id, time, rawMode: official.rawMode, rawGroup: official.rawGroup,
        source: 'official-replay', modeEvidence: 'official-history' };
      const nextRecords = [...records, frame];
      const nextMatches = existing ? matches.map(row => row === existing ? match : row) : [...matches, match];
      if (save(nextRecords, nextMatches, true)) { records = nextRecords; matches = nextMatches; notify(); }
    } catch { attempted = true; } // A failed lookup, read or parse is retried with a later scan.
    finally {
      clearTimeout(timer);
      if (replayWork === job) {
        // Keep this candidate if the shared lookup clock deferred it.
        if ((attempted || job.signal.aborted) && eligible()) replayQueue.delete(official.gameId);
        replayWork = null; nextReplayAt = Date.now() + REPLAY_INTERVAL;
      }
    }
  }
  function pollBackfill(now) {
    if (!replayWork && !historyRequest?.silent && !replayQueue.size && now < nextReplayScan) return;
    if (!canBackfill()) { deferReplayScan(); replayWork?.abort(); return; }
    if (replayWork || now < nextReplayAt || records.length >= RECORD_LIMIT) return;
    const wait = replayWait(ctx.window);
    const proxy = read(() => ctx.game.getServerProxy());
    if (wait || !proxy || proxy.IsOffline || !recordManager(ctx)) {
      nextReplayAt = now + Math.max(wait, REPLAY_INTERVAL);
      return;
    }
    for (const [id, official] of replayQueue) {
      if (now - official.endedAt <= 8 * 86400000 && backfillTarget(official, records, matches, RECORD_LIMIT)) {
        void backfillOne(official);
        return;
      }
      replayQueue.delete(id);
    }
    if (now >= nextReplayScan && Number.isFinite(firstRecordTime(records, matches))) queryHistory(true);
  }
  function saveHistory(data) {
    const merged = mergeHistory(records, matches, data);
    if (merged.matches === matches) return 0;
    if (!save(merged.records, merged.matches)) {
      historyRequest = null; historyStatus = '补收战绩保存失败，请稍后重新刷新'; notify(); return null;
    }
    records = merged.records; matches = merged.matches;
    requestMatchSync();
    return merged.added;
  }
  function acceptRankedDetail(data) {
    if (!rankedHistory || storageBlocked || saveFailed || restoring || reviewing) return;
    const own = data.roster.filter(row => row.account === who.id);
    if (own.length !== 1 || !rankedHistory.rows.some(row => row.gameId === data.id)) return;
    const rows = rankedHistory.rows.map(row => row.gameId === data.id ? { ...row, seat: own[0].seat, roster: data.roster } : row);
    const added = saveHistory({ ...rankedHistory, rows });
    if (added) {
      if (historyRequest) historyRequest.added += added;
      historyStatus = `已补收 ${added} 局战绩`; notify();
    }
  }
  function accept(type, data) {
    if (type === 'MsgGameTurnNtf') { rosterOpen = false; return; }
    sync(); if (!who.id) return;
    if (contributionSettled && ['ClientLeavetableRep', 'ClientEnterpageRep'].includes(type)) {
      contributionSettled = false;
      contributionLobbyUntil = Date.now() + 30000;
    }
    if (type === 'ClientSitdownRep' && data.result === 1 || type === 'MsgReconnectGame' || type === 'ClientLoginRep') {
      contributionSettled = false; contributionLobbyUntil = 0;
    }
    if (type === 'ClientGameRecordInfoRep') { acceptHistory(data); return; }
    if (type === RANKED_DETAIL_EVENT) { acceptRankedDetail(data); return; }
    if (type === 'SmsgGameSetCharacter') refreshHistory();
    if (type === 'ClientEnterpageRep') { reset(); tableEvidence = null; joinedSeat = firstSeat = opening = null; inTraining = false; lastSaved = null; return; }
    if (type === 'ClientTrainingRep' && data.result !== 1) return;
    if (type === 'ClientTrainingRep' || data.training) {
      const game = active;
      reset(); tableEvidence = null; joinedSeat = firstSeat = opening = null; inTraining = true; lastSaved = null;
      discardProvisionalFrame(game);
      return;
    }
    if (type === 'ClientSitdownRep') { if (data.result === 1) { reset(); inTraining = data.viewer === true;
      joinedSeat = data.viewer === true ? null : validSeat(data.seat); firstSeat = opening = null;
      tableEvidence = { mode: eligibleMode(data.rawMode, data.rawGroup), rawMode: data.rawMode, rawGroup: data.rawGroup, modeEvidence: 'native-table-join' }; } return; }
    if (viewer() || data.viewer) { reset(); firstSeat = opening = null; return; }
    if (type === 'MsgGameOver') { settle(data); return; }
    if (['ClientLeavetableRep', 'MsgReconnectGame', 'ClientLoginRep'].includes(type)) { reset(); tableEvidence = null; joinedSeat = firstSeat = opening = null; inTraining = false; lastSaved = null; return; }
    if (type === 'GsCModifyUserseatNtf') {
      reset(); firstSeat = lastSaved = null;
      const own = data.infos.filter(row => row.account === who.id);
      const seats = data.infos.map(row => row.seat);
      const validRoster = !seats.includes(null) && new Set(seats).size === seats.length;
      opening = { seats, seat: validRoster && own.length === 1 ? own[0].seat : null };
      rosterOpen = opening.seat !== null;
      return;
    }
    if (saveFailed || storageBlocked || restoring) return;
    if (type === 'MsgGameDealCharacter' || type === 'MsgGameDealCharacterPaiwei') {
      const evidence = tableEvidence || data.mode;
      if (data.type === 1 || data.type === 9 && evidence.mode === 26) {
        reset(); captureNotice = captureDetail = '';
        if (!inTraining && canObserve(evidence)) {
          const selfSeat = observedSeat(data);
          if (opening && selfSeat === null) return;
          rosterOpen = true;
          active = { ...evidence, id: `${data.time}-${ctx.window.crypto?.randomUUID?.() || records.length}`, time: data.time, selfSeat,
            selected: null, perSeatCandidates: Boolean(data.candidates) };
          const side = observedSide(data, selfSeat, evidence.mode);
          active.position = side?.position ?? null; active.figure = side?.figure ?? null;
          const general = data.candidates ? data.candidates[selfSeat] ?? [] : data.general;
          draft = { ...capture(null, { type: 'frame', mode: evidence.mode, general, time: data.time }), ...evidence,
            seat: selfSeat, position: active.position, figure: active.figure };
        }
      } else if (data.type === 3 && draft) draft = capture(draft, { type: 'change', general: data.general });
      notify();
    } else if (type === 'SmsgGameSetCharacter') {
      if (contribution && rosterOpen && !inTraining && canObserve(tableEvidence || data.mode)) observeSelection(data.infos);
      const selfSeat = observedSeat(data);
      if (selfSeat === null) { if (draft) error = '无法确认自己的座位，已舍弃当前出框与战绩。'; reset(); notify(); return; }
      const selected = data.infos.filter(r => r.seat === selfSeat).map(r => r.id); if (!selected.length) return;
      // A per-seat candidate list only belongs to the seat it was dealt to.
      if (active?.perSeatCandidates && active.selfSeat !== selfSeat) {
        draft = null;
        active.frameId = null;
        active.position = active.figure = null;
      }
      const evidence = tableEvidence || data.mode;
      if (!active && !inTraining && canObserve(evidence)) active = { ...evidence, id: `${data.time}-${ctx.window.crypto?.randomUUID?.() || matches.length}`, time: data.time, selfSeat };
      if (!active) return;
      const rankSeats = data.infos.map(r => r.seat);
      if (rankedPosition(selfSeat, selfSeat, rankSeats) !== null) active.rankSeats = rankSeats;
      active.selected = ids(selected); active.selfSeat = selfSeat;
      const side = observedSide(data, selfSeat, active.mode);
      active.position=side?.position ?? active.position ?? null;active.figure=side?.figure ?? active.figure ?? null;
      if(draft)draft={...draft,seat:selfSeat,position:active.position,figure:active.figure};
      if (draft?.general.length) { draft = capture(draft, { type: 'select', selected }); if (!draft) { error = '选中武将不在候选中，已舍弃当前对局。'; active = null; notify(); return; } commit(); }
      else if (active.frameId) {
        const frame = records.find(row => row.id === active.frameId);
        if (frame && active.selected.every(id => frame.general.includes(id)))
          updateSavedFrame({ selected: active.selected, position: active.position, figure: active.figure });
      }
    } else if (type === 'MsgEnterGameStageNtf' || type === 'GsCFirstPhaseRole') {
      if (type === 'GsCFirstPhaseRole') firstSeat = validSeat(data.firstSeat);
      const selfSeat = observedSeat(data), side = observedSide(data, selfSeat, active?.mode);
      if(active && selfSeat===active.selfSeat){
        active.position = side?.position ?? active.position ?? null;active.figure = side?.figure ?? active.figure ?? null;
        if(draft)draft={...draft,seat:active.selfSeat,position:active.position,figure:active.figure};
        else if(active.frameId)updateSavedFrame({position:active.position,figure:active.figure});
      }
      commit();notify();
    }
  }
  sync();
  if (!readRecordedNames) names = generalNames(read(() => ctx.game.getConfigData('character')));
  ctx.native.observe({
    ...(!recordOnly && { ClientGameRecordInfoRep: projectHistory, [RANKED_DETAIL_EVENT]: projectRankedDetail }),
    ClientEnterpageRep: () => ({}), ClientTrainingRep: p => ({ result: field(p, 'Result') }),
    ClientSitdownRep: p => ({ result: field(p, 'Result'), rawMode: field(p, 'TypeID'), rawGroup: field(p, 'GroupID'), viewer: field(p, 'IsViewer'), seat: field(p, 'SeatID') }),
    GsCModifyUserseatNtf: p => {
      if (field(p, 'IsGameStart') !== true) return null;
      const infos = field(p, 'Infos');
      if (!Array.isArray(infos) || infos.length > 8) throw new Error('开局座位名单格式无效');
      return { infos: infos.map(r => ({ seat: validSeat(r.SeatID), account: String(r.ClientID) })) };
    },
    MsgGameDealCharacter: p => { const type = Number(field(p, 'Type')); return [1, 3, 9].includes(type) ? { type, general: ids(field(p, 'Datas')), time: Date.now(), mode: mode(), training: trainingRoom(), ...projectSeat(), viewer: viewer() } : null; },
    MsgGameDealCharacterPaiwei: p => {
      const table = field(p, 'randomHt');
      const candidates = [0, 1, 2, 3].map(seat => ids(read(() => table.get(seat).Datas) ?? []));
      return { type: 1, candidates, time: Date.now(), mode: mode(), training: trainingRoom(), ...projectSeat(), viewer: viewer() };
    },
    GsCFirstPhaseRole: p => ({ ...projectSeat(), firstSeat: field(p, 'SeatID') }),
    SmsgGameSetCharacter: p => { const infos = field(p, 'Infos'); if (!Array.isArray(infos) || infos.length > 32) throw new Error('选将确认格式无效');
      return { ...projectSeat(), infos: infos.map(r => ({ seat: r.SeatID, id: r.CharacterID })), mode: mode(), training: trainingRoom(), time: Date.now(), viewer: viewer() }; },
    MsgEnterGameStageNtf: projectSeat,
    ...(contribution && { MsgGameTurnNtf: () => ({}) }),
    MsgGameOver: p => {
      const seat = projectSeat(), protocol = read(() => p.Protocol) ?? p;
      const id = contribution ? gameId(field(p, 'GameId') ?? field(p, 'game_id')
        ?? field(protocol, 'game_id') ?? read(() => protocol.Data.ProtoObj.game_id)) : null;
      return { ...projectSettlement(p, seat.selfSeat), gameId: id, accountSeat: seat.accountSeat, training: trainingRoom(), viewer: viewer() };
    },
    ClientLeavetableRep: () => ({}), MsgReconnectGame: () => ({}), ClientLoginRep: () => ({}),
  }, accept, gap);
  async function refreshNames() {
    sync(); if (!who.id || loading || ctx.scope.signal.aborted) return;
    if (readRecordedNames) {
      const next = readRecordedNames(records, matches);
      if (next !== names) {
        names = next;
        notify();
      }
      return;
    }
    const expected = who.id, generation = epoch;
    nameAttempts++; nextNamesAt = Date.now() + 30000; loading = true; notify();
    try {
      const config = await ctx.game.loadConfigData('character');
      if (!ctx.scope.signal.aborted && ctx.native.account().id === expected && epoch === generation) {
        if (config == null) { nameAttempts--; return; }
        const next = generalNames(config);
        if (!Object.keys(next).length) throw new Error('武将名称配置为空');
        names = next; namesReady = true; namesError = '';
        if (matches.some(row => row.source === 'official-history' && !row.syncUnverified)) requestMatchSync();
      }
    } catch (e) { if (!ctx.scope.signal.aborted && ctx.native.account().id === expected && epoch === generation) { namesError = String(e?.stack || e); notify(); } }
    finally { if (!ctx.scope.signal.aborted && ctx.native.account().id === expected && epoch === generation) { loading = false; notify(); } }
  }
  const initialize = () => {
    sync();
    if (recordOnly) return;
    contribution?.update(who.id, matches);
    if (contributionLobbyUntil && (contributionLobbyUntil < Date.now()
      || ctx.game.getScene() && !ctx.game.isInGame() && canOfferContribution())) {
      const inTime = contributionLobbyUntil >= Date.now();
      contributionLobbyUntil = 0;
      if (inTime && onContributionInvite && contribution.offer()) onContributionInvite();
    }
    checkMatchBinding();
    const round = replayCloud();
    if (round && round !== cloudRound && !syncWork) {
      cloudRound = round;
      if (!syncRequested) { syncRequested = true; syncQuiet = true; }
    }
    if (syncRequested) void syncMatches();
    if (!who.id || !canQueryHistory(who.id)) historyAccount = '';
    else if (historyAccount !== who.id) { refreshHistory(); if (historyRequest) historyAccount = who.id; }
    if (transport?.backfillReady) pollBackfill(Date.now());
    if (who.id && (readRecordedNames || !namesReady && !loading && nameAttempts < 3 && Date.now() >= nextNamesAt)) void refreshNames();
  };
  ctx.scope.timeout(initialize, 0); ctx.scope.interval(initialize, 500);
  if (transport?.localBackup) {
    ctx.scope.interval(requestMatchSync, 60000);
    ctx.scope.listen(ctx.window, BACKUP_RESTORED, requestMatchSync);
    ctx.scope.listen(ctx.window, SYNC_HISTORY_UPDATED, event => {
      if (event.detail?.includes('matches')) requestMatchSync();
    });
  }
  ctx.scope.add(() => { listeners.clear(); reset(); resetMatchSync(); pending = null; epoch++; });
  return {
    contribution,
    view() { sync(); return { who, records, matches, startedAt, gaps, draft, error: error || namesError, captureNotice, captureDetail, canRetrySave: saveFailed || Boolean(pending) || reviewFailed, historyStatus, historyLoading: Boolean(historyRequest && !historyRequest.silent), names, loading, storageBlocked, discardedBaisheng, reviewing: reviewing || reviewFailed, restoring, canSyncMatches, syncBound: Boolean(bindingKey()), syncStatus, syncLoading: syncVisible }; },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    refreshNames, refreshHistory,
    syncVerifiedMatches() { sync(); requestMatchSync(); },
    async uploadVerifiedMatches(account) {
      sync();
      if (!account || who.id !== account) throw new Error('当前账号已变更');
      checkMatchBinding();
      if (!await syncMatches(true)) throw new Error('战绩暂不可上传，请在赛后或同步空闲时重试');
    },
    dismissCaptureNotice() { captureNotice = captureDetail = ''; notify(); },
    async restore(file) { sync(); if (!who.id || restoring || reviewing || storageBlocked) return; const expected = who.id; restoring = true; notify();
      try {
        if (file.size > 32 * 1024 * 1024) throw new Error('备份超过32MiB上限');
        const value = JSON.parse(await file.text());
        if (ctx.scope.signal.aborted || ctx.native.account().id !== expected) return;
        if (value.format !== BACKUP_FORMAT || value.schema !== 1 || String(value.accountId) !== expected) throw new Error('只接受当前账号的出框与胜率统计工具箱备份');
        const incoming = validateRows(value.records), battles = validateRows(value.matches || [], true);
        const merge = (old, added, battle = false) => { const map = new Map(old.map(r => [r.id, r])); for (const r of added) {
          const current = map.get(r.id);
          if (current) {
            const contents = row => JSON.stringify(row, (key, value) => key === 'syncUnverified' ? undefined : value);
            if (contents(current) !== contents(r)) throw new Error('备份存在同ID内容冲突，未导入');
          } else map.set(r.id, battle && r.source === 'official-history' ? { ...r, syncUnverified: true } : r);
        }
          if (map.size > RECORD_LIMIT) throw new Error('恢复后超过10000条上限，未导入'); return [...map.values()]; };
        const cleaned=knownSides(merge(records, incoming),merge(matches, battles, true));
        const next=cleaned.records,nextMatches=cleaned.matches;
        if (save(next, nextMatches)) { records = next; matches = nextMatches; error = ''; if (records.some(needsModeReview)) await repair(expected, epoch); }
      } catch (e) { if (!ctx.scope.signal.aborted && ctx.native.account().id === expected) fail(e); }
      finally { if (!ctx.scope.signal.aborted && ctx.native.account().id === expected) { restoring = false; notify(); } }
    },
    clear() { sync(); if (!who.id || reviewing || restoring) return;
      historyRequest = rankedHistory = null; historyStatus = '';
      const before = { blocked: storageBlocked, startedAt, gaps }; storageBlocked = false; startedAt = Date.now(); gaps = 0;
      if (save([], [])) { records = []; matches = []; reset(); resetMatchSync(); pending = null; lastSaved = null; error = ''; }
      else { storageBlocked = before.blocked; startedAt = before.startedAt; gaps = before.gaps; } notify(); },
    retry() { sync(); if (reviewFailed) { error = ''; void repair(who.id, epoch); return; }
      if (pending) { if (save(pending.records, pending.matches)) { records = pending.records; matches = pending.matches; pending = null; error = ''; } }
      else if (save()) { error = ''; commit(); } notify(); },
  };
}
