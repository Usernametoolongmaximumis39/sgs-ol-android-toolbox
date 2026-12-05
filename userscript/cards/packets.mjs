import { projectMessage } from '@toolbox/src/core/protocol.js';

// The server proxy normally exposes decoded getters. Some forwarded messages
// expose only the native PB body. Interpret each list in its own protocol.
const fields = {
  MsgGamePlayCardNtf: { CardList: 'data' },
  PubGsCMoveCard: {
    FromID: 'fromId', FromZone: 'fromZone', FromPosition: 'fromPosition', FromZoneParam: 'fromZoneParam',
    ToID: 'toId', ToZone: 'toZone', ToPosition: 'toPosition', ToZoneParam: 'toZoneParam',
    MoveType: 'typeMove', CardIDs: 'data', CardCount: 'cardCnt', SpellID: 'spellId', SrcSeatID: 'srcSeatId',
  },
  PubGsCUseSpell: { SeatID: 'srcSeatId', SpellID: 'spellId', EffectIndex: 'effectIndex', CardCount: 'useCardCount' },
  GsCRoleOptTargetNtf: {
    SeatID: 'opt_seat_id', SrcSeatID: 'spell_caster_seat', TargetSeatID: 'target_seat_id',
    SpellID: 'spell_id', Type: 'opt_type', Param: 'param', Params: 'datas',
  },
  CGsRoleSpellOptRep: { SeatID: 'seat_id', SpellID: 'spell_id', Type: 'opt_type', Datas: 'data' },
  MsgClientOperateInGameNtf: { Type: 'uType', SeatID: 'uSrcSeatId', MsgID: 'uParam', MData: 'data' },
  GsCUpdateRoleDataExNtf: { SeatID: 'seat_id', IsSpell: 'bspell', DataID: 'id', Datas: 'data' },
  MsgGameTurnNtf: { TurnCnt: 'turn' },
  GsCGamephaseNtf: { SeatID: 'curSeatId', Round: 'phase' },
};

export function projectCardMessage(type, packet) {
  const payload = projectMessage(type, packet);
  const names = fields[type];
  if (!names || payload.isSend) return payload;
  const pb = packet?.Protocol?.ProtoObj ?? packet?.ProtoObj ?? packet?.Protocol?.Data?.ProtoObj;
  if (!pb) return payload;

  const fallback = {};
  for (const [key, name] of Object.entries(names)) {
    if (payload[key] == null || Array.isArray(payload[key]) && !payload[key].length) fallback[key] = pb[name];
  }
  if (type === 'PubGsCUseSpell' && pb.datas) {
    const destinations = pb.destCount ?? 0, cards = pb.useCardCount ?? 0;
    if (Number.isInteger(destinations) && destinations >= 0 && destinations <= 32 &&
        Number.isInteger(cards) && cards >= 0 && cards <= 2048 && destinations + cards <= pb.datas.length) {
      if (!payload.DestSeatIDs?.length) fallback.DestSeatIDs = Array.prototype.slice.call(pb.datas, 0, destinations);
      if (!payload.CardIDs?.length) fallback.CardIDs = Array.prototype.slice.call(pb.datas, destinations, destinations + cards);
    }
  }
  return { ...payload, ...projectMessage(type, fallback) };
}
