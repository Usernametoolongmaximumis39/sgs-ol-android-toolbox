import { seatLabel, ZONE_NAMES } from './model.js';
import { read } from '../../shared/safe-read.js';
import { nativeSeat, nativeSeatId } from '../../core/seat.js';
import { handSource } from './source-memory.js';

const singleLine = text => typeof text === 'string' ? text.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim() : '';
const cleanName = value => singleLine(value).replace(/<[^>]*>/g, '').trim().slice(0, 36);

// Older records mix persistent card notes (展示, 炁, 捷悟…) with cumulative
// movement history. Only the latter is superseded by the current acquisition.
const movementTags = new Set(['摸牌', '弃牌获得', ...Object.values(ZONE_NAMES)]);
export function cardNotes(record) {
  if (!Array.isArray(record?.tags)) return '';
  return record.tags.filter(tag => typeof tag === 'string' && !movementTags.has(tag) &&
    !tag.startsWith('来自')).join(' / ');
}

// SpellID belongs to the effect of the move. Looking up the moved card's
// physical ID or the last spell cast at the table would give the wrong name.
export function sourceSkillNames(game) {
  let current, size = 0, fields, rowsById;
  const names = new Map();
  return id => {
    if (!id) return '';
    if (id === 6) return '五谷丰登';
    if (id === 83) return '火攻';
    if (id === 4) return '顺手牵羊'; // Native SkillId.SHUNQIAN
    if (names.has(id)) return names.get(id);
    const configured = read(() => {
      const config = game.getConfigData?.('cha_spell'), data = config?.root ?? config;
      const rows = data?.GameSpells?.spell;
      if (!Array.isArray(rows) || !rows.length) return '';
      if (current !== rows || size !== rows.length) {
        const keys = data.abbreviation?.field ?? data.abbreviation;
        fields = new Map(Array.isArray(keys) ? keys.map(field => [field?.Long, field?.Short]) : []);
        const key = fields.get('id') || 'a';
        rowsById = new Map();
        for (const row of rows) if (row) rowsById.set(Number(row.id ?? row[key]), row);
        current = rows; size = rows.length;
      }
      const row = rowsById.get(id);
      return cleanName(row?.H5_name || row?.[fields.get('H5_name')]) || cleanName(row?.name || row?.[fields.get('name') || 'c']);
    });
    const name = configured || read(() => {
      const skill = game.getClass?.('Skill')?.GetInstance?.(id);
      return Number(skill?.ID) === id ? cleanName(skill.Name) : '';
    });
    // The table may still be loading when the first hand is dealt.
    if (name) names.set(id, name);
    return name || '';
  };
}

// Resolve only public generals on the actual source seat, never a nickname or view index.
function publicGeneral(game, id) {
  return read(() => {
    const ui = game.getSeatUIs?.()?.find(item => !item.destroyed && nativeSeatId(item) === id);
    const seat = nativeSeat(ui);
    if (!seat || seat.destroyed || seat.IsFull === false || seat.IsHideGeneral || seat.GeneralHidden) return '';
    for (const slot of [0, 1]) {
      const general = slot ? seat.General2 ?? seat.SecondGeneral : seat.General;
      const avatar = slot ? ui.seatAvatarFu ?? ui.fuSeatUI?.seatAvatar : ui.seatAvatar ?? ui.SeatAvatar;
      if (!general || general.IsHide || general.IsShow === false || general.IsShibing ||
          avatar?.destroyed || avatar?.IsHide || avatar?.visible === false ||
          avatar?.generalCard && avatar.generalCard !== general || !slot && seat.IsGeneralShow === false) continue;
      const shown = typeof seat.IsFaceUp === 'function' ? seat.IsFaceUp(slot) === true :
        general.IsShow === true || general.IsVisible === true || !slot && seat.IsGeneralShow === true ||
        avatar?.generalCard === general;
      if (!shown) continue;
      const name = cleanName(general.CardName || general.Name || general.GeneralName || general.generalName);
      if (name && !/^(未知|暗将|未亮将|士兵|[？?]+)$/.test(name)) return name;
    }
    return '';
  }) || '';
}

function player(state, id, general = '') {
  if (id === state.selfSeatId) return '你';
  const seat = state.seats[id];
  const position = seat?.position;
  const name = general || singleLine(seat?.name);
  return position && name ? position + '号位 ' + name : name || singleLine(seatLabel(state, id));
}

export function createSourceReader(ctx, shortNames = {}) {
  const skillName = sourceSkillNames(ctx.game);
  return (state, id, possible = false) => {
    if (possible || state.selfSeatId == null || !state.origins?.[id] || !ctx.settings.get('labels', true)) return null;
    const entry = handSource(state, id);
    if (!entry || entry.holder !== state.selfSeatId && !ctx.settings.get('reveals', true)) return null;
    const { from, giver, skill, actor, move } = entry;
    const effect = skillName(skill);
    const area = ({ 1: '牌堆', 2: '弃牌堆', 5: '手牌', 6: '装备区', 7: '判定区' })[from];
    const general = from === 5 && giver != null && giver !== entry.holder ? publicGeneral(ctx.game, giver) : '';
    const owner = giver != null && player(state, giver, general);
    const position = state.seats[giver]?.position;
    const origin = area && (owner ? owner + '的' + area : area);
    const action = move === 11 ? '交换' : move === 27 ? '给牌' : move === 8 ? '取牌' : '';
    const transfer = owner && from === 5 && giver !== entry.holder;
    if (!effect && !transfer && ![2, 6, 7].includes(from)) return null;

    const fallback = transfer ? '来自' + owner : area;
    const text = typeof shortNames[effect] === 'string' ? shortNames[effect] : effect || fallback;
    const who = position ? position + '号位' : singleLine(state.seats[giver]?.name) || action || '转手';
    if (effect === '五谷丰登' || effect === '火攻') {
      const reason = effect === '五谷丰登' ? '五谷' : effect;
      return { text: reason, brief: reason, compact: '', detail: '工具箱来源 · ' + effect };
    }
    const label = general || (transfer && position && effect ? position + text : text);
    const brief = general || (effect ? label : transfer ? who : area);
    const compact = transfer && position ? position + '位' : effect ? '' : transfer ? action : area?.slice(0, 2);
    const cause = effect && actor != null && actor !== entry.holder ? player(state, actor, actor === giver ? general : '') + '的「' + effect + '」' : effect || action;
    const physical = owner && giver === actor && effect && actor !== entry.holder ? '其' + area : origin;
    const detail = transfer && move === 27 && entry.holder === state.selfSeatId && (!effect || actor === giver)
      ? owner + (effect ? '通过「' + effect + '」' : '') + '交给你'
      : [cause, physical && '来自' + physical].filter(Boolean).join(' · ');
    return { text: label, brief, compact, ...(general && { general: true }), detail: '工具箱来源 · ' + detail };
  };
}
