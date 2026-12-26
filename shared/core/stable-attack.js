import { read } from '../shared/safe-read.js';

// hd_roguelike: 稳定进攻, plot 2209, spell 13197, pra1=6.
const LIMIT = 6;
const slashSkills = new Set([1, 11111, 11112, 11114]);
const validSeat = id => Number.isInteger(id) && id >= 0 && id < 255;

export function hasStableAttack(ui, seat) {
  return read(() => ui.zhanFaItems?.some(item => item && !item.destroyed &&
    (Number(item.PlotID) === 2209 || Number(item.SkillId) === 13197))) ||
    read(() => seat.Rogue1v1Zhanfas?.includes(2209)) ||
    read(() => seat.GetAllZhanfaIds?.()?.some(id => Number(id) === 2209)) ||
    read(() => seat.HasSkill?.(13197)) === true;
}

function isSlash(data, physical, getCardMeta) {
  const spell = Number(data.SpellID ?? 0);
  // A converted card's material is not the card used. Only consult the
  // public physical definition when the use has no overriding spell.
  if (spell !== 0 || !physical) return slashSkills.has(spell);
  const id = Number(data.CardID) || (data.CardIDs?.length === 1 && Number(data.CardIDs[0]));
  if (!(id > 0)) return false;
  const card = getCardMeta(id);
  return slashSkills.has(card.firstSkillId) || /^(?:普通|火焰?|雷电?|冰霜?)?杀$/.test(card.name);
}

// Ordinary Sha counters can omit free uses or reset between play phases.
// The remake feeds projected card events even before the tactic icons mount.
export function createStableAttack(getCardMeta) {
  let owner, phase, turn, used = 0, complete = false;
  function reset(known = false, seat) {
    owner = seat;
    phase = turn = undefined;
    used = 0;
    complete = known;
  }
  function observe(type, data) {
    if (data?.isSend) return;
    switch (type) {
      case 'MsgGamePlayCardNtf':
        reset(!data.IsResume && !!data.CardList?.length);
        break;
      case 'MsgGameOver': case 'ClientLeavetableRep': case 'ClientLoginRep':
      case 'MsgReconnectGame': case 'MsgReconnectGameHand': case 'toolbox:gap':
        reset(false);
        break;
      case 'MsgGameTurnNtf':
        if (!validSeat(data.SeatID)) break;
        if (data.IsResume) reset(false, data.SeatID);
        else if (owner !== data.SeatID || (turn !== undefined && turn !== data.TurnCnt)) reset(true, data.SeatID);
        turn = data.TurnCnt;
        break;
      case 'GsCGamephaseNtf':
        if (!validSeat(data.SeatID)) break;
        if (data.Round === 0 && (phase !== 0 || owner !== data.SeatID)) reset(true, data.SeatID);
        else if (owner !== undefined && owner !== data.SeatID) reset(false, data.SeatID);
        owner = data.SeatID;
        phase = data.Round;
        break;
      case 'PubGsCUseCard': case 'MsgNtfUseCardType': {
        const physical = type === 'PubGsCUseCard';
        const seat = physical ? data.SeatID : data.CastSeatID;
        if (!validSeat(seat) || seat !== owner || Number(data.useType ?? 1) !== 1 || used >= LIMIT) break;
        if (isSlash(data, physical, getCardMeta)) used++;
        break;
      }
    }
  }
  function remaining(seat) {
    if (!validSeat(seat)) return null;
    if (owner === seat && used >= LIMIT) return 0;
    if (!complete) return null;
    return owner === seat ? LIMIT - used : LIMIT;
  }
  return { observe, remaining, reset };
}
