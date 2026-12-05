import { read } from '../../shared/info-runtime.js';
import { sameSyncMatch } from '../../shared/match-sync-records.js';
import { retainedScope } from './battle.js';
import { sideOf } from './groups.js';

export function firstRecordTime(records, matches) {
  let first = Infinity;
  for (const rows of [records, matches]) for (const row of rows) {
    if (Number.isFinite(row.time) && row.time > 0 && !row.syncUnverified && retainedScope(row)
      && sideOf(row) !== 'unknown') first = Math.min(first, row.time);
  }
  return first;
}

export function backfillTarget(official, records, matches, limit) {
  const id = `official:${official.gameId}`;
  if (records.length >= limit || official.time <= firstRecordTime(records, matches)) return null;
  const existing = matches.find(row => row.gameId === official.gameId);
  if (existing) {
    if (!sameSyncMatch(existing, official) || !retainedScope(existing)
      || existing.rawMode !== official.rawMode || existing.rawGroup !== official.rawGroup
      || records.some(row => row.id === existing.id)) return null;
    return { id: existing.id, existing };
  }
  if (matches.length >= limit || records.some(row => row.id === id) || matches.some(row => row.id === id)) return null;
  const linked = new Set(matches.filter(row => row.gameId).map(row => row.id));
  const nearby = row => row.mode === official.mode && retainedScope(row)
    && (!row.rawMode || row.rawMode === official.rawMode) && (!row.rawGroup || row.rawGroup === official.rawGroup)
    && (row.time >= official.time - 120000 && row.time <= official.time + 30000
      || Math.abs(row.endedAt - official.endedAt) <= 15000);
  // Leave ambiguous legacy entries to the existing local history reconciliation.
  if (records.some(row => !linked.has(row.id) && nearby(row)) || matches.some(row => !row.gameId && nearby(row))) return null;
  return { id };
}

export function replayConnection(ctx) {
  const login = ctx.native.manager('LoginManager', 'error', candidate => 'LoginUserName' in candidate);
  const account = read(() => login.LoginUserName);
  const area = Number(read(() => ctx.game.getClass('GameContext').ServerID));
  if (typeof account !== 'string' || !account.trim() || !Number.isSafeInteger(area) || area <= 0) return null;
  return { account, area };
}

