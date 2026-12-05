import { Reader, fields, messages, number, unwrap, expand, MAX_FILE_BYTES, MAX_EVENT_BYTES, MAX_EVENTS, SERVER_TAG } from '../../shared/replay-file.js';
import { sameGenerals } from '../../shared/match-sync-records.js';
import { capture } from './model.js';
import { eligibleMode, rankedPosition } from './battle.js';
import { sideOf } from './groups.js';

const gameModels = { 26: [7, 14], 35: [33], 44: [37] };
const seatCounts = { 26: 4, 35: 3, 44: 2 };
const deal = 108001, selected = 108015, settlement = 108023, firstRole = 108031, oldFirstRole = 21272;
const generalIds = body => messages(body, 5).map(row => number(row, 1));

export async function readAppearanceReplay(bytes, account, official, signal) {
  if (!bytes?.length || bytes.length > MAX_FILE_BYTES || signal?.aborted
    || eligibleMode(official.rawMode, official.rawGroup) !== official.mode) return null;
  const data = new Reader(await unwrap(bytes));
  const version = data.string();
  if (!/^\d+\.\d+\.\d+$/.test(version) || Number(version.replace(/\./g, '')) < 3310 || data.string() !== SERVER_TAG) return null;
  data.take(12);
  for (let i = 0; i < 4; i++) data.string();
  data.take(8);
  if (data.uint32() !== official.rawMode || data.uint32() !== official.rawGroup) return null;
  data.take(4);
  data.string();
  const headerSize = data.uint32();
  if (headerSize > MAX_EVENT_BYTES) return null;
  const header = fields(data.take(headerSize));
  const model = number(header, 3), room = gameModels[official.mode];
  if (!room?.includes(model) || number(header, 4) !== official.rawMode || number(header, 5) !== official.rawGroup) return null;
  const roster = messages(header, 50);
  const seats = roster.map(row => number(row, 1));
  const own = roster.filter(row => {
    const uid = row.get(2)?.at(-1);
    return typeof uid === 'bigint' && String(uid) === account;
  });
  if (own.length !== 1 || seats.length !== seatCounts[official.mode] || new Set(seats).size !== seats.length || seats.some(id => id >= 8)) return null;
  const seat = number(own[0], 1), ownMask = 1 << seat;
  let opening, slots, selection, firstSeat, ownResult, lastTime = 0;
  for (let count = 0; data.remaining > 4; count++) {
    if (count >= MAX_EVENTS) return null;
    if (count % 512 === 0 && count) await new Promise(resolve => setTimeout(resolve, 0));
    if (signal?.aborted) return null;
    const time = data.uint32(), direction = data.uint32(), mask = data.uint32(), kind = data.uint32();
    if (time < lastTime) return null;
    lastTime = time;
    data.take(4);
    const frameVersion = data.uint32();
    if (frameVersion < 3310) return null;
    const protobuf = kind > 100000 ? data.uint32() : 0;
    const compressed = data.uint16() > 0;
    const size = data.uint32();
    if (size > MAX_EVENT_BYTES) return null;
    const payload = data.take(size);
    if (direction !== 1) continue;
    // Settlement bodies contain the full roster even if the recipient mask omits our seat.
    if (!(kind === settlement || kind === deal && mask === ownMask
      || [selected, firstRole, oldFirstRole].includes(kind) && (mask & ownMask))) continue;
    const bytes = compressed ? await expand(payload, 'deflate', MAX_EVENT_BYTES) : payload;
    if (kind !== oldFirstRole && protobuf !== 1) return null;
    const body = kind === oldFirstRole ? null : fields(bytes);
    if (kind === deal && !selection) {
      const type = number(body, 1);
      if (type === 1) {
        const next = generalIds(body);
        if (!next.length || next.some(id => !id)) return null;
        if (slots && (slots.length !== next.length || slots.some((id, index) => id !== next[index]))) return null;
        slots = next;
        opening ??= capture(null, { type: 'frame', mode: official.mode, general: slots, time: official.time });
      } else if (type === 3) {
        const next = generalIds(body), slot = number(body, 2);
        if (!slots || next.length !== 1 || !next[0] || slot >= slots.length) return null;
        slots[slot] = next[0];
        opening = capture(opening, { type: 'change', general: next });
      }
    } else if (kind === selected && opening && !selection) {
      const choice = messages(body, 3).filter(row => number(row, 1) === seat).map(row => number(row, 2)).filter(Boolean);
      if (!choice.length) continue;
      if (!sameGenerals(choice, official.general) || !choice.every(id => slots.includes(id))) return null;
      selection = capture(opening, { type: 'select', selected: choice });
    } else if ((kind === firstRole || kind === oldFirstRole) && official.mode !== 35 && !ownResult) {
      const next = kind === firstRole ? number(body, 1) : bytes[0];
      if (!seats.includes(next) || firstSeat !== undefined && firstSeat !== next) return null;
      firstSeat = next;
    } else if (kind === settlement && body.get(14)?.at(-1)?.toString() === official.gameId) {
      const rows = messages(body, 5).filter(row => number(row, 1) === seat);
      if (!selection || number(body, 1) !== model || number(body, 15) !== official.rawMode || number(body, 16) !== official.rawGroup
        || rows.length !== 1 || number(rows[0], 4) !== official.result) return null;
      ownResult = rows[0];
      break;
    }
  }
  if (!selection || !ownResult || signal?.aborted) return null;
  const position = official.mode === 26 ? rankedPosition(seat, firstSeat, seats)
    : official.mode === 44 && firstSeat !== undefined ? (seat === firstSeat ? 1 : 2) : null;
  const figure = official.mode === 35 ? number(ownResult, 2) : null;
  if (official.mode === 35 && figure !== official.figure) return null;
  const result = { ...selection, seat, position, figure };
  return sideOf(result) === 'unknown' ? null : result;
}
