import { read } from '../../shared/safe-read.js';

export const HUAGUANG = 4026, DANGMO = 4029;
const CAILIAN = 4027;
// CardZoneType is authoritative. All three forms share one passive skill.
const FORMS = new Map([
  [1, { name:'武器', mask:64 }],
  [2, { name:'防具', mask:2048 }],
  [9, { name:'宝物', mask:2097152 }],
]);
const LABELS = [null, '切换形态', '切换花色'];

// Native CardType distinguishes equipment in the hand from the equipped slots.
const HAND_TYPES = 1 | 256 | 512 | 16 | 128 | 4194304 | 1024; // normal, basic, trick, equipment, weapon, armor, treasure
const EQUIP = 4;

function falseEquipChoice(hand, seat, selector) {
  if (hand.seat !== seat || !hand.AreChoosingCard || !Array.isArray(hand.equipCardUis) ||
      typeof selector?.isEquipedCardAllow !== 'function' || typeof selector.IsAllowCardType !== 'function' ||
      (seat.CurrentCardSelector && seat.CurrentCardSelector !== selector)) return;
  const ui = hand.equipCardUis.find(item => item?.Card?.FirstSkill?.ID === CAILIAN);
  const card = ui?.Card;
  if (!card?.Equipped || ui.destroyed || ui.Selected || card.Selected || hand.activatedSkillEquip === ui ||
      (card.Seat && card.Seat !== seat) || !selector.IsAllowCardType(HAND_TYPES)) return;
  const form = FORMS.get(card.CardZoneType);
  if (form && !selector.IsAllowCardType(EQUIP | form.mask)) return card;
}

export function bindCailianEquipment(scope, self, active) {
  const hand = self.cardContainer;
  if (typeof hand.PrivateUpdateCardUis !== 'function') return;
  return scope.patch(hand, 'PrivateUpdateCardUis', original => function(...args) {
    // Without equipment permission, the client falls back to the equipment's
    // Activated skill. CaiLian is a passive skill, not a clickable hand card.
    const restore = read(() => {
      const selector = this.selectCardContext?.CardSelector;
      const card = falseEquipChoice(this, self.seat, selector);
      if (!card || self.cardContainer !== this || !active()) return;
      return scope.patch(selector, 'isEquipedCardAllow', allow => function(candidate, ...rest) {
        if (candidate === card) return false;
        return allow.call(this, candidate, ...rest);
      });
    });
    try { return original.apply(this, args); }
    finally { restore?.(); }
  });
}

export function selectorSkill(selector) {
  return selector?.visible ? Number(selector.spell?.SkillId ?? selector.spell?.ID) : 0;
}

function mainMenu(selector, seat) {
  if (selectorSkill(selector) !== HUAGUANG || selector.seat !== seat || selector.destroyed) return;
  const { spell, btnList } = selector;
  if (spell.Seat !== seat || spell.selectedOption !== 0 || typeof spell.onSelectMainOption !== 'function' ||
      !Array.isArray(btnList) || btnList.length !== 3) return;
  // The follow-up zone and suit pickers also have options numbered 1 and 2.
  const buttons = [];
  for (const button of btnList) {
    const data = button?.Data, option = data?.callBackParams?.[0];
    if (!data || button.destroyed || data.thisObject !== spell || data.callBack !== spell.onSelectMainOption ||
        ![0, 1, 2].includes(option) || buttons[option]) return;
    buttons[option] = button;
  }
  return buttons;
}

export function createCailianDisplay() {
  let saved;
  function clear() {
    if (!saved) return;
    const { selector, spell, labels, original, message } = saved;
    saved = null;
    // Laya recycles buttons. Never write into the next prompt or undo a later edit.
    if (selector.destroyed || selector.spell !== spell) return;
    for (const { button, data, label, replacement } of labels) {
      if (!button.destroyed && button.Data === data && button.label === replacement) button.label = label;
    }
    if (selector.txtOptMsg?._innerHTML === message && labels.every(item => item.button.Data === item.data)) {
      selector.OperateMessage = original;
    }
  }
  function update(self) {
    const selector = self?.spellSelector;
    const buttons = mainMenu(selector, self?.seat);
    if (!buttons) return clear();
    if (saved && (saved.selector !== selector || saved.labels.some(({button, data}) => button.Data !== data))) clear();
    if (!saved) {
      const labels = [1, 2].map(i => ({ button:buttons[i], data:buttons[i].Data, label:buttons[i].label, replacement:LABELS[i] }));
      saved = { selector, spell:selector.spell, labels };
      for (const { button, replacement } of labels) button.label = replacement;
    }
    const equipped = read(() => selector.spell.GetEquippedCaiLianData());
    const form = equipped === null ? '未装备' : FORMS.get(equipped?.zone)?.name ?? '未知';
    const message = `点击确认后必须替换，无法取消（当前形态：${form}）`;
    const current = selector.txtOptMsg?._innerHTML;
    if (typeof current !== 'string' || current === message) return;
    if (current !== saved.message) saved.original = current;
    saved.message = message;
    selector.OperateMessage = message;
  }
  return { update, clear };
}

// DangMo always supplies both rows, even when the server allows just one.
// An unavailable widget alone does not imply that the other option is mandatory.
export function onlyDangmoOption(selector, seat) {
  if (selectorSkill(selector) !== DANGMO || selector.seat !== seat || selector.spell.Seat !== seat) return;
  const buttons = selector.btnList;
  if (!Array.isArray(buttons) || buttons.length !== 2) return;
  let choice;
  for (const button of buttons) {
    const data = button?.Data;
    if (!data || button.destroyed || data.callBack || data.sendType !== 0 || ![1, 2].includes(data.sendData) ||
        typeof data.enabled !== 'boolean' || button._enabled !== data.enabled) return;
    if (data.enabled) {
      if (choice) return;
      choice = button;
    }
  }
  if (buttons[0].Data.sendData !== buttons[1].Data.sendData) return choice;
}
