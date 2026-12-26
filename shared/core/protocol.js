import { cardFieldNames, cardPacketWrappers } from '../shared/card-packet-fields.js';

// Only these public packet fields may cross into the observation journal.
// Never enumerate a native packet, its prototypes, a login model or a buffer.
const observationFieldNames = {
  Datas: [...cardFieldNames.Datas, 'data'], error_id: [...cardFieldNames.error_id, 'errCode'],
  isSend: [...cardFieldNames.isSend, 'is_send'], IsResume: [...cardFieldNames.IsResume, 'is_resume'],
  CastSeatID: ['CastSeatID', 'castSeatId'], ItemID: ['ItemID', 'itemId'], ItemParams: ['ItemParams', 'param'],
  Figure: ['Figure', 'figure'], IsReset: ['IsReset', 'isReset'], Players: ['Players', 'players'],
  RealModel: ['RealModel', 'realModel'], TypeID: ['TypeID', 'TypeId', 'typeID', 'typeId'], Result: ['Result', 'result'],
};
const schemas = {
  MsgGamePlayCardNtf: ['CardList', 'IsResume', 'SeatID'],
  PubGsCMoveCard: ['FromID', 'FromZone', 'FromPosition', 'FromZoneParam', 'ToID', 'ToZone', 'ToPosition', 'ToZoneParam', 'MoveType', 'CardIDs', 'CardCount', 'SpellID', 'SrcSeatID'],
  PubGsCUseCard: ['SeatID', 'CardID', 'CardIDs', 'SpellID', 'useType'],
  MsgNtfUseCardType: ['CastSeatID', 'SpellID', 'useType'],
  decodeRogueLikeItemEffectNtf: ['ItemID', 'ItemParams', 'error_id'],
  PubGsCUseSpell: ['SeatID', 'SrcSeatID', 'SpellID', 'CardIDs', 'CardCount', 'EffectIndex', 'DestSeatIDs'],
  MsgGameTurnNtf: ['SeatID', 'TurnCnt', 'IsResume'], GsCGamephaseNtf: ['SeatID', 'Round'], MsgGameRoundNtf: ['isPassed'],
  MsgReconnectGame: [], MsgReconnectGameHand: ['SeatIndex', 'CardIDs', 'Count'],
  decodeClientGetCardInfoResp: ['SeatID', 'CardIDs', 'error_id'],
  decodeGameDealPileTopCardList: ['list_card_id', 'IsResume'],
  ClientHappyGetFriendHandcardRep: ['SeatID', 'CardIDs', 'error_id'],
  SmsgGameSetCharacter: ['Infos'], GsCGuoZhanSetCharacter: ['SeatID', 'GeneralData'],
  GsCRoleOptTargetNtf: ['SpellID', 'SeatID', 'SrcSeatID', 'TargetSeatID', 'Type', 'Param', 'Params'],
  CGsRoleSpellOptRep: ['SpellID', 'SeatID', 'Type', 'Datas'], SmsgGamePlayerDead: ['SeatID', 'MurSeatID', 'Figure', 'IsReset'],
  GsCUpdateRoleDataExNtf: ['SeatID', 'IsSpell', 'DataID', 'Datas'],
  MsgClientOperateInGameNtf: ['SeatID', 'Type', 'MsgID', 'MData'],
  MsgGameOver: ['Players', 'IsResume'], ClientLeavetableRep: [], ClientLoginRep: ['userID'],
  ClientSitdownRep: ['Result', 'RealModel'], CsClientReconnectinfoNtf: ['TypeID'],
};
// Compile the allowlist once, not for every message (and again for PB fallbacks).
const projections = Object.fromEntries(Object.entries(schemas).map(([type, fields]) => [type,
  [...fields, 'isSend'].map(key => [key, observationFieldNames[key] || cardFieldNames[key] || [key]]),
]));
const lists = new Set(['CardList', 'CardIDs', 'DestSeatIDs', 'list_card_id', 'Infos', 'GeneralData', 'Params', 'Datas', 'ItemParams', 'MData', 'Players']);
const shortLists = new Set(['Infos', 'GeneralData', 'DestSeatIDs', 'Players']);
export const isObservedMessage = type => typeof type === 'string' && Object.hasOwn(schemas, type);
const get = (object, key) => { try { return object?.[key]; } catch { return undefined; } };
const scalar = value => value === null || ['string', 'number', 'boolean'].includes(typeof value) ? (typeof value === 'string' ? value.slice(0, 256) : value) : undefined;
const loginUserId = packet => get(packet, 'userID') ?? get(packet, 'UserID') ?? get(packet, 'userId');
function smallList(value, key) {
  const length = get(value, 'length'), cap = shortLists.has(key) ? 32 : 2048;
  if (!Number.isInteger(length) || length < 0 || length > cap) throw new Error(`${key} 长度超限或无效`);
  const result = [];
  const fields = key === 'Infos' ? ['SeatID', 'CharacterID'] : key === 'GeneralData' ? ['index', 'cardID']
    : key === 'Players' ? ['SeatID', 'Result', 'IsEscape'] : ['CardId', 'CardID', 'cardId', 'cardID', 'id'];
  for (let i = 0; i < length; i++) {
    const item = get(value, i);
    if (item && typeof item === 'object') {
      const record = {};
      for (const field of fields) { const val = scalar(get(item, field)); if (val !== undefined) record[field] = val; }
      result.push(record);
    } else result.push(scalar(item));
  }
  return result;
}
export function packetSources(payload) {
  const sources = [], queue = [payload], seen = new Set();
  // At most twelve wrapper objects, never their arbitrary nested properties.
  for (let i = 0; i < queue.length && i < 12; i++) {
    const source = queue[i];
    if (!source || typeof source !== 'object' || seen.has(source)) continue;
    seen.add(source); sources.push(source);
    for (const key of cardPacketWrappers) { const value = get(source, key); if (value && typeof value === 'object' && queue.length < 12) queue.push(value); }
  }
  return sources;
}

export function projectMessage(type, payload) {
  if (!isObservedMessage(type)) return null;
  if (type === 'ClientLoginRep') {
    // The native dispatcher wraps the reply in an object with a Protocol getter.
    const userID = scalar(loginUserId(payload) ?? loginUserId(get(payload, 'Protocol')));
    return userID === undefined ? {} : { userID };
  }
  const fields = schemas[type];
  if (!fields.length) return {};
  return projectFields(type, packetSources(payload));
}

export function projectFields(type, sources) {
  const result = {};
  for (const [key, names] of projections[type]) {
    let empty;
    outer: for (const source of sources) for (const name of names) {
      const value = get(source, name);
      if (value === undefined || value === null) continue;
      // `data` also names a protocol wrapper, not necessarily the PB integer list.
      if (key === 'Datas' && name === 'data' && !Array.isArray(value) && !ArrayBuffer.isView(value)) continue;
      // Other journal consumers still need the settlement signal with no roster.
      if (key === 'Players' && (!Array.isArray(value) || get(value, 'length') > 32)) continue;
      const projected = lists.has(key) ? smallList(value, key) : scalar(value);
      if (projected === undefined) continue;
      if (Array.isArray(projected) && !projected.length) { empty = projected; continue; }
      result[key] = projected; break outer;
    }
    if (!(key in result) && empty) result[key] = empty;
  }
  if (type === 'SmsgGamePlayerDead') {
    const pb = sources.map(source => get(source, 'ProtoObj')).find(value => value && typeof value === 'object');
    if (pb) {
      const decoded = sources.find(source => get(source, 'ClassName') === type
        && (get(source, 'ProtoObj') === pb || get(get(source, 'Data'), 'ProtoObj') === pb));
      // The native decoded death wrapper maps omitted seat scalars to 0.
      // The game uses those seats for the death and kill record. It uses an
      // invalid seat to omit the attacker, so preserve proved decoded zero.
      for (const [field, wire] of [['SeatID', 'src_seat_id'], ['MurSeatID', 'mur_seat_id']]) {
        if (!Object.hasOwn(pb, wire) && (result[field] !== 0 || get(decoded, field) !== 0)) delete result[field];
      }
    }
  }
  return result;
}
