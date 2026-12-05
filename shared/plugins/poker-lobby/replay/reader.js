import { Reader, fields, number, messages, string, MAX_FILE_BYTES, MAX_EVENT_BYTES, MAX_EVENTS, SERVER_TAG, unwrap, expand } from '../../../shared/replay-file.js';
export { Reader, fields, number, signed, messages, numbers, MAX_FILE_BYTES, isReplayCandidate } from '../../../shared/replay-file.js';

const BATTLE_EVENTS = new Set([
  201000, 201001, 201004, 201005, 201006, 201013, 201014, 201017, 201019, 201020, 201021,
  201025, 201028, 201029, 201030, 201032, 201033, 201034, 201035, 201037, 201071, 108023,
]);
const DECISION_REQUESTS = new Set([201023, 201027, 201031]);

function readServerHeader(data) {
  const version = data.string();
  if (!/^\d+\.\d+\.\d+$/.test(version) || data.string() !== SERVER_TAG) return null;
  const formatVersion = Number(version.replace(/\./g, ''));
  if (formatVersion < 3310) throw new Error(`暂不支持这份录像的版本 ${version}`);
  data.take(8);
  const durationSeconds = data.uint32();
  for (let i = 0; i < 4; i++) data.string();
  data.take(8);
  const mode = data.uint32();
  const section = data.uint32();
  data.take(4);
  data.string();
  return { version, durationSeconds, mode, section };
}

export async function readReplay(bytes, signal, { passthrough = false } = {}) {
  if (!bytes?.length || bytes.length > MAX_FILE_BYTES) {
    if (passthrough) return null;
    throw new Error('录像文件大小须在 12 MB 以内');
  }
  let data, info;
  try {
    data = new Reader(await unwrap(bytes));
    info = readServerHeader(data);
  } catch (error) {
    if (passthrough) return null;
    throw error;
  }
  if (!info) {
    if (passthrough) return null;
    throw new Error('请选择重制版导出的三国斗地主多视角录像');
  }
  const { version, durationSeconds, mode, section } = info;
  if (mode !== 175) {
    if (passthrough) return null;
    throw new Error('这份录像不属于扑克牌三国斗地主模式');
  }
  const headerSize = data.uint32();
  if (headerSize > MAX_EVENT_BYTES) throw new Error('录像头信息超过读取上限');
  const header = fields(data.take(headerSize));
  if (number(header, 3) !== 47 || number(header, 4) !== mode || number(header, 5) !== section) {
    throw new Error('这份录像不属于扑克牌三国斗地主模式');
  }
  const seatClientIds = new Map();
  const seats = messages(header, 50).map(row => {
    const id = number(row, 1);
    // The native replay header calls this field uid and matches it to ClientId.
    const uid = row.get(2)?.at(-1);
    if (typeof uid === 'bigint' && uid > 0n && uid <= 0xffffffffn) seatClientIds.set(id, String(uid));
    return { id, name: string(row, 3).slice(0, 64) };
  });
  seats.sort((a, b) => a.id - b.id);
  if (seats.length !== 3 || new Set(seats.map(seat => seat.id)).size !== 3 || seats.some(seat => seat.id > 8)) {
    throw new Error('录像没有包含三个可用座位');
  }
  const events = [];
  let previous = 0;
  let frameCount = 0;
  while (data.remaining) {
    if (signal?.aborted) throw new Error('录像读取已取消');
    const time = data.uint32();
    if (!data.remaining) break; // Some recordings end with a timestamp only.
    if (time < previous || ++frameCount > MAX_EVENTS) throw new Error('录像时间顺序或消息数量无效');
    previous = time;
    const direction = data.uint32();
    const mask = data.uint32();
    const kind = data.uint32();
    data.take(4);
    const frameVersion = data.uint32();
    const protobuf = frameVersion > 2217 && kind > 100000 ? data.uint32() : 0;
    if (frameVersion > 2217 && frameVersion < 3310 && kind > 100000) data.take(8);
    const compressed = frameVersion >= 3310 && data.uint16() > 0;
    const size = data.uint32();
    if (size > MAX_EVENT_BYTES) throw new Error('录像单条消息超过读取上限');
    const payload = data.take(size);
    const request = direction === 2 && DECISION_REQUESTS.has(kind);
    if (!request && (direction !== 1 || !BATTLE_EVENTS.has(kind))) continue;
    if (protobuf !== 1) throw new Error('录像包含暂不支持的牌局消息编码');
    const bytes = compressed ? await expand(payload, 'deflate', MAX_EVENT_BYTES) : payload;
    events.push({ time, kind, mask, body: fields(bytes), ...(request ? { request } : {}) });
  }
  if (!events.some(event => event.kind === 201005 || event.kind === 201035)) throw new Error('录像缺少可回放的牌局记录');
  return { version, seats, seatClientIds, events, frameCount, duration: Math.max(durationSeconds * 1000, previous) };
}
