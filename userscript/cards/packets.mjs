import { packetSources, projectFields, projectMessage } from '@toolbox/src/core/protocol.js';
import { read } from '@toolbox/src/shared/safe-read.js';

// The server proxy normally exposes decoded getters. Some forwarded messages
// expose only the native PB body. Interpret each list in its own protocol.
const fields = {
  MsgGamePlayCardNtf: { CardList: 'data' },
  PubGsCMoveCard: { MoveType: 'typeMove', CardIDs: 'data', CardCount: 'cardCnt' },
  MsgNtfUseCardType: { CastSeatID: 'cast_seat_id' },
  PubGsCUseSpell: { SeatID: 'srcSeatId', CardCount: 'useCardCount' },
  GsCRoleOptTargetNtf: {
    SeatID: 'opt_seat_id', SrcSeatID: 'spell_caster_seat', TargetSeatID: 'target_seat_id',
    Params: 'datas',
  },
  MsgClientOperateInGameNtf: { Type: 'uType', SeatID: 'uSrcSeatId', MsgID: 'uParam', MData: 'data' },
  GsCUpdateRoleDataExNtf: { IsSpell: 'bspell', DataID: 'id' },
  MsgGameTurnNtf: { SeatID: 'curSeatId', TurnCnt: 'turn' },
  GsCGamephaseNtf: { SeatID: 'curSeatId', Round: 'phase' },
};

export function projectCardMessage(type, packet) {
  const names = fields[type];
  if (!names) return projectMessage(type, packet);
  const sources = packetSources(packet);
  const payload = projectFields(type, sources);
  if (payload.isSend) return payload;

  const fallback = {};
  for (const [key, name] of Object.entries(names)) {
    if (payload[key] != null && (!Array.isArray(payload[key]) || payload[key].length)) continue;
    for (const source of sources) {
      const value = read(() => source[name]);
      if (value == null) continue;
      // A wrapper named data is not a list. Empty outer getters must not hide the PB body.
      if (name === 'data' || name === 'datas') {
        if ((!Array.isArray(value) && !ArrayBuffer.isView(value)) || !value.length) continue;
      }
      fallback[key] = value;
      break;
    }
  }
  const pb = type === 'PubGsCUseSpell' && sources.find(source => read(() =>
    (Array.isArray(source.datas) || ArrayBuffer.isView(source.datas)) && source.datas.length));
  if (pb) {
    const destinations = pb.destCount ?? 0, cards = pb.useCardCount ?? 0;
    if (Number.isInteger(destinations) && destinations >= 0 && destinations <= 32 &&
        Number.isInteger(cards) && cards >= 0 && cards <= 2048 && destinations + cards <= pb.datas.length) {
      if (!payload.DestSeatIDs?.length) fallback.DestSeatIDs = Array.prototype.slice.call(pb.datas, 0, destinations);
      if (!payload.CardIDs?.length) fallback.CardIDs = Array.prototype.slice.call(pb.datas, destinations, destinations + cards);
    }
  }
  return Object.keys(fallback).length ? { ...payload, ...projectFields(type, [fallback]) } : payload;
}
