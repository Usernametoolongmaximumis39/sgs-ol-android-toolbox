import { BATTLE_ACCOUNT_ID, CONTRIBUTION_BACKFILL, CONTRIBUTION_BATCH, DEVICE_PROOF,
  contributionQuarter, normalizeBattleRoster, openContributionQuarters, validBattleSeat } from '../../shared/battle-contributions.js';
import { eligibleMode, rankedPosition, retainedScope } from './battle.js';
import { sideOf } from './groups.js';

const settingsKey = account => `account:${account}:contribution-v1`;
const receiptsKey = account => `account:${account}:contribution-receipts-v1`;
const rostersKey = account => `account:${account}:contribution-rosters-v1`;
const choices = ['off', 'stats', 'public'];
const initial = { choice: 'off', revision: 0 };
const invitationsByPage = new WeakMap();

export function contributionRecord(row) {
  if (row.source !== 'official-history' || row.modeEvidence !== 'official-history' || row.syncUnverified
    || !retainedScope(row) || eligibleMode(row.rawMode, row.rawGroup) !== row.mode
    || typeof row.gameId !== 'string' || !/^[1-9]\d{0,19}$/.test(row.gameId) || BigInt(row.gameId) > 0xffffffffffffffffn
    || !validBattleSeat(row.seat) || ![0, 1, 255].includes(row.result)
    || !Number.isSafeInteger(row.endedAt) || !Array.isArray(row.general) || !row.general.length || row.general.length > 8
    || row.general.some(id => !Number.isInteger(id) || id <= 0 || id > 0x7fffffff)) return null;
  const side = sideOf(row);
  if (side === 'unknown') return null;
  return { gameId: row.gameId, seat: row.seat, endedAt: row.endedAt, rawMode: row.rawMode, rawGroup: row.rawGroup,
    side, result: row.result, generals: [...new Set(row.general)], ...(row.mode === 26 && { position: row.position }) };
}

function observedRoster(match, players, selections, firstSeat) {
  const { mode, seat } = match;
  const seats = players.map(player => player.seat);
  const rankedFirst = firstSeat ?? (seat + 5 - match.position) % 4;
  const singleFirst = firstSeat ?? (match.position === 1 ? seat : seats.find(value => value !== seat));
  const roster = players.map(({ seat: playerSeat, figure, result }) => {
    let position = null;
    if (mode === 26) position = rankedPosition(playerSeat, rankedFirst, seats);
    if (mode === 44) position = playerSeat === singleFirst ? 1 : 2;
    return { seat: playerSeat, position, side: sideOf({ mode, position, figure }), result, generals: selections.get(playerSeat) };
  });
  // Landlord games identify the player by role. FixedViewId can still be populated by the client.
  return normalizeBattleRoster(mode, roster, { seat, result: match.result, side: sideOf(match), generals: match.general,
    position: mode === 35 ? null : match.position });
}

export function createContribution(ctx, { now = Date.now, request = ctx.devBattleContribution } = {}) {
  let account = '', matches = [], job = null, next = 0, retry = 5000;
  const registration = new Map();
  const page = ctx.document ?? ctx.window;
  if (!invitationsByPage.has(page)) invitationsByPage.set(page, new Set());
  const offered = invitationsByPage.get(page);
  const state = () => account ? ctx.storage.get(settingsKey(account), initial) : initial;
  const save = value => ctx.storage.set(settingsKey(account), value);
  const cancel = () => { job?.abort(); next = 0; };
  function readRosters(clock) {
    try {
      const stored = ctx.storage.get(rostersKey(account), {});
      const current = Object.fromEntries(Object.entries(stored).filter(([, row]) => row?.endedAt >= clock - CONTRIBUTION_BACKFILL));
      if (Object.keys(stored).length !== Object.keys(current).length) saveRosters(current);
      return current;
    } catch { return {}; }
  }
  function saveRosters(rows) {
    try { ctx.storage.set(rostersKey(account), rows); } catch {} // Existing own uploads still work if optional storage is unavailable.
  }

  async function pump() {
    if (job || !account || ctx.scope.signal.aborted || ctx.native.account().id !== account || now() < next) return;
    const consent = state();
    if (consent.choice === 'off' && !consent.pendingClose) return;
    const clock = now(), periods = openContributionQuarters(clock);
    const open = new Set(periods.map(value => value.key));
    const syncPublic = consent.choice === 'public' && consent.quarter === periods[0].key;
    // Replay eligible records once to attach their month to previously counted reports.
    const publicReceipt = `month/${consent.revision}`;
    const expected = account, stop = new AbortController();
    job = stop;
    const current = () => !stop.signal.aborted && !ctx.scope.signal.aborted
      && account === expected && ctx.native.account().id === expected && state().revision === consent.revision;
    try {
      if (consent.pendingClose) {
        await request('unshare', { revision: consent.pendingClose }, consent.device, stop.signal);
        if (!current()) return;
        save({ ...consent, pendingClose: 0 });
      }
      if (consent.choice === 'off') return;
      const allReceipts = ctx.storage.get(receiptsKey(account), {}), receipts = {};
      const rosters = readRosters(clock);
      for (const quarter of open) receipts[quarter] = allReceipts[quarter] || {};
      const batches = new Map();
      for (const match of matches) {
        if (match.endedAt < consent.since - CONTRIBUTION_BACKFILL || match.endedAt > clock + 90000) continue;
        const row = contributionRecord(match);
        if (!row) continue;
        const { key: quarter } = contributionQuarter(row.endedAt);
        if (!open.has(quarter)) continue;
        const publish = syncPublic && row.endedAt >= consent.publicSince - CONTRIBUTION_BACKFILL;
        const key = `${row.gameId}/${row.seat}`;
        const receipt = receipts[quarter][key];
        const hasMonth = typeof receipt === 'string' && (receipt === 'month' || receipt.startsWith('month/'));
        if (publish ? receipt === publicReceipt : hasMonth) continue;
        const bucket = `${quarter}/${publish}`;
        if (!batches.has(bucket)) batches.set(bucket, { quarter, publish, rows: [] });
        const roster = normalizeBattleRoster(match.mode, rosters[row.gameId]?.roster, row);
        batches.get(bucket).rows.push({ key, row, roster });
      }
      if (Object.keys(allReceipts).some(quarter => !open.has(quarter))) ctx.storage.set(receiptsKey(account), receipts);
      for (const { quarter, publish, rows } of batches.values()) {
        if (!current()) return;
        let shared = false;
        if (publish) {
          const key = `${quarter}/${consent.revision}`;
          if (!registration.has(key)) {
            const allowed = await request('share', { id: account, quarter, revision: consent.revision }, consent.device, stop.signal);
            if (!current()) return;
            registration.set(key, allowed);
          }
          shared = registration.get(key);
        }
        const limit = rows.some(item => item.roster) ? Math.floor(CONTRIBUTION_BATCH / 2) : CONTRIBUTION_BATCH;
        for (let i = 0; i < rows.length; i += limit) {
          if (!current()) return;
          const batch = rows.slice(i, i + limit);
          // An older collector still accepts the normal row in the same batch.
          const payload = batch.flatMap(({ row, roster }) => roster ? [row, { gameId: row.gameId, seat: row.seat, roster }] : [row]);
          await request('contribute', { rows: payload, ...(shared && { revision: consent.revision }) },
            shared ? consent.device : null, stop.signal);
          if (!current()) return;
          for (const item of batch) receipts[quarter][item.key] = publish ? publicReceipt : 'month';
          ctx.storage.set(receiptsKey(account), receipts);
          if (batch.some(item => item.roster)) {
            const pending = readRosters(now());
            for (const { row, roster } of batch) if (roster) delete pending[row.gameId];
            saveRosters(pending);
          }
        }
      }
      next = now() + 15000;
      retry = 5000;
    } catch {
      if (current()) { next = now() + retry; retry = Math.min(retry * 2, 300000); }
    } finally { job = null; }
  }

  ctx.scope.interval(pump, 2000);
  ctx.scope.add(cancel);
  return {
    captureRoster(gameId, match, players, selections, firstSeat) {
      if (!gameId || !account || ctx.native.account().id !== account) return;
      try {
        if (state().choice === 'off') return;
        const roster = observedRoster(match, players, selections, firstSeat);
        if (roster) saveRosters({ ...readRosters(now()), [gameId]: { endedAt: match.endedAt, roster } });
      } catch {} // Roster capture must not block the existing local record.
    },
    update(id, rows) {
      if (id !== account) { cancel(); registration.clear(); account = id; retry = 5000; }
      matches = rows;
    },
    offer() {
      const consent = state();
      if (!account || consent.neverInvite || consent.choice !== 'off' || offered.has(account)) return false;
      offered.add(account);
      return true;
    },
    dismissInvite(permanent = false) {
      if (!account || ctx.native.account().id !== account) return false;
      if (permanent) {
        try { save({ ...state(), neverInvite: true }); }
        catch { return false; }
      }
      offered.add(account);
      return true;
    },
    settings() {
      const consent = state();
      return { choice: consent.choice, canPublish: BATTLE_ACCOUNT_ID.test(account), neverInvite: consent.neverInvite === true,
        renewal: consent.choice === 'public' && consent.quarter !== contributionQuarter(now()).key };
    },
    choose(choice) {
      if (!account || ctx.native.account().id !== account || !choices.includes(choice)
        || choice === 'public' && !BATTLE_ACCOUNT_ID.test(account)) return false;
      const consent = state(), clock = now(), quarter = contributionQuarter(clock).key;
      if (consent.choice === choice && (choice !== 'public' || quarter === consent.quarter)) return true;
      const revision = Math.max(consent.revision + 1, clock);
      try {
        const device = choice === 'public' && !consent.device
          ? (ctx.createContributionDeviceProof?.()
            ?? Array.from(ctx.window.crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join(''))
          : consent.device;
        if (choice === 'public' && !DEVICE_PROOF.test(device)) return false;
        save({ ...consent, choice, revision, device,
          since: consent.choice === 'off' ? clock : consent.since,
          ...(choice === 'public' ? { quarter, publicSince: clock }
            : { pendingClose: consent.choice === 'public' ? revision : consent.pendingClose }) });
      } catch { return false; }
      if (choice === 'off') saveRosters({});
      offered.add(account);
      cancel(); registration.clear(); void pump();
      return true;
    },
  };
}
