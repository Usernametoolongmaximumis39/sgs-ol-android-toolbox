export const BATTLE_CONTRIBUTION_ORIGIN = 'http://127.0.0.1:17436';
export const BATTLE_BACKUP_ORIGIN = 'http://127.0.0.1:17437';
export const BATTLE_LOOKUP_URL = 'https://battle.3gs.xyz/';
export const BATTLE_RANKINGS_URL = `${BATTLE_LOOKUP_URL}rankings/`;
export const BATTLE_RANKINGS_PAUSED = true;
export const BATTLE_MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;
export const CONTRIBUTION_BACKFILL = 30 * 86400000;
export const CONTRIBUTION_BATCH = 100;
export const BATTLE_ACCOUNT_ID = /^\d{10}$/;
export const DEVICE_PROOF = /^[a-f0-9]{64}$/;
const seatCounts = { 26: 4, 35: 3, 44: 2 };

export function validBattleSeat(seat) {
  return Number.isInteger(seat) && seat >= 0 && seat < 8;
}

export function validBattleGenerals(ids) {
  return Array.isArray(ids) && ids.length > 0 && ids.length <= 8 && new Set(ids).size === ids.length
    && ids.every(id => Number.isInteger(id) && id > 0 && id <= 0x7fffffff);
}

export function normalizeBattleRoster(mode, rows, own) {
  if (!Array.isArray(rows) || rows.length !== seatCounts[mode]) return null;
  const members = [];
  for (const row of rows) {
    if (!row || !validBattleSeat(row.seat) || !validBattleGenerals(row.generals) || ![0, 1, 255].includes(row.result)) return null;
    const { seat, position, side, result, generals } = row;
    if (mode === 35) {
      if (position !== null || !['landlord', 'farmer'].includes(side)) return null;
    } else if (!Number.isInteger(position) || position < 1 || position > rows.length
      || side !== ((position === 1 || position === 4) ? 'first' : 'second')) return null;
    members.push({ seat, position, side, result, generals: [...generals].sort((a, b) => a - b) });
  }
  members.sort((a, b) => a.seat - b.seat);
  if (new Set(members.map(row => row.seat)).size !== members.length) return null;
  if (mode === 35 ? members.filter(row => row.side === 'landlord').length !== 1
    : new Set(members.map(row => row.position)).size !== members.length) return null;
  if (mode === 26) {
    const first = members.find(row => row.position === 1).seat;
    if (members.some((row, index) => row.seat !== index || row.position !== (index - first + 4) % 4 + 1)) return null;
  }
  const self = members.find(row => row.seat === own.seat);
  return self && self.side === own.side && self.result === own.result
    && (own.position == null || own.position === self.position)
    && self.generals.length === own.generals.length && self.generals.every(id => own.generals.includes(id)) ? members : null;
}

const UTC8 = 8 * 3600000;
const GRACE = 7 * 86400000;

export function contributionMonth(time) {
  const clock = new Date(time + UTC8);
  return `${clock.getUTCFullYear()}-${String(clock.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monthInContributionQuarter(month, quarter) {
  return typeof month === 'string' && BATTLE_MONTH.test(month)
    && `${month.slice(0, 4)}-${Math.ceil(Number(month.slice(5)) / 3)}` === quarter;
}

export function contributionQuarter(time) {
  const clock = new Date(time + UTC8);
  const year = clock.getUTCFullYear(), month = Math.floor(clock.getUTCMonth() / 3) * 3;
  return { key: `${year}-${month / 3 + 1}`, start: Date.UTC(year, month, 1) - UTC8,
    end: Date.UTC(year, month + 3, 1) - UTC8 };
}

export function openContributionQuarters(now) {
  const current = contributionQuarter(now);
  return now < current.start + GRACE ? [current, contributionQuarter(current.start - 1)] : [current];
}
