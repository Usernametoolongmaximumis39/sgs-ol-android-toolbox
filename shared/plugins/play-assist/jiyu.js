import { field, read } from '../../shared/info-runtime.js';
import { nativeSeat, nativeSeatId, nativeSeatOccupied } from '../../core/seat.js';

const JIYU = 7178;
// JiYuXin keeps the first seven fields of the native skill update in this order.
const RECORD_LABELS = ['♥', '♦', '♠', '♣', '基', '锦', '装'];

function validRecords(records) {
  return Array.isArray(records) && records.length === RECORD_LABELS.length
    && RECORD_LABELS.every((_, index) => Number.isInteger(records[index]) && records[index] >= 0);
}

function recordLabel(records) {
  return validRecords(records) ? RECORD_LABELS.filter((_, index) => records[index] > 0).join('\u2009') : '';
}

function fitLabel(item, originalPadding) {
  item.adjustLabelSize?.();
  if (!originalPadding || !(item.labelWidth > 0) || !(item.width > 0)) return;
  const [top, right, bottom, left] = originalPadding.split(',').map(Number);
  // Keep the original insets when the short label fits and make room on the
  // left for longer records while preserving space for the native extra-skill badge.
  const minLeft = Math.min(left, item.IsExSpell ? 16 : 4);
  const available = item.width - right - minLeft - 2;
  if (available <= 0) return;
  if (item.labelWidth > available && item.labelSize > 0) {
    item.labelSize = Math.max(1, Math.floor(item.labelSize * available / item.labelWidth));
  }
  const inset = Math.max(minLeft, Math.min(left, Math.floor(item.width - right - item.labelWidth - 2)));
  const padding = [top, right, bottom, inset].join(',');
  if (item._labelPadding.join(',') !== padding) item.labelPadding = padding;
}

export function createJiyuDisplay(game, getSeats) {
  const tags = new Map();
  let active, recordScene, synced = new WeakMap();

  function reset() { recordScene = undefined; synced = new WeakMap(); }

  function useScene(scene) {
    if (scene === recordScene) return;
    reset();
    recordScene = scene;
  }

  function sync(scene, ui, data) {
    const seat = nativeSeat(ui);
    if (!seat || !Array.isArray(data) || data.length !== 8) return;
    const records = data.slice(0, RECORD_LABELS.length);
    if (!validRecords(records)) return;
    useScene(scene);
    synced.set(seat, { records, skill: read(() => seat.GetGeneralSkill?.(JIYU)) });
  }

  function observe(packet) {
    if (field(packet, 'IsSpell') !== true || Number(field(packet, 'DataID')) !== JIYU) return;
    const seatId = Number(field(packet, 'SeatID'));
    if (!Number.isInteger(seatId) || seatId < 0 || seatId >= 255) return;
    const scene = game.getScene();
    const ui = getSeats(scene).find(ui => nativeSeatId(ui) === seatId);
    if (ui) sync(scene, ui, field(packet, 'Datas'));
  }

  function restoreFrame(scene, frame) {
    if (!Array.isArray(frame?.players)) return;
    const seats = getSeats(scene);
    for (const player of frame.players) {
      if (!Array.isArray(player?.role_spell_data)) continue;
      const entry = player.role_spell_data.find(spell => spell?.bspell === true && Number(spell.id) === JIYU);
      if (!entry) continue;
      const ui = seats.find(ui => nativeSeatId(ui) === Number(player.seat_id ?? 0));
      if (ui) sync(scene, ui, entry.data);
    }
  }

  function recordsFor(seat, skill, buttonSkill) {
    const saved = synced.get(seat);
    if (saved && (!saved.skill || saved.skill === skill)) return saved.records;
    if (saved) synced.delete(seat);
    return validRecords(skill?.recordData) ? skill.recordData : buttonSkill?.recordData;
  }

  function clearButton() {
    if (!active) return;
    const { item, skill, original, label, originalPadding, appliedPadding } = active;
    active = undefined;
    if (item.destroyed) return;
    if (originalPadding && item._labelPadding?.join(',') === appliedPadding && appliedPadding !== originalPadding) {
      item.labelPadding = originalPadding;
    }
    if (item.Skill === skill && item.label === label) {
      item.label = original;
      item.adjustLabelSize?.();
    }
  }

  function updateButton(self, seat) {
    const item = !seat.IsDead && self.skillItems?.find(node => node && !node.destroyed && node.visible !== false
      && Number(node.Skill?.SkillId ?? node.Skill?.ID) === JIYU);
    const skill = item && read(() => seat.GetGeneralSkill?.(JIYU));
    const label = item && recordLabel(recordsFor(seat, skill, item.Skill));
    if (active && (active.item !== item || active.skill !== item.Skill || !label)) clearButton();
    if (!label) return;

    const padding = item._labelPadding?.join(',');
    active ??= { item, skill: item.Skill, original: item.label, originalPadding: padding };
    const nativeLabelChanged = item.label !== active.label;
    const nativePaddingChanged = padding !== active.appliedPadding;
    if (nativeLabelChanged) active.original = item.label;
    if (nativePaddingChanged) active.originalPadding = padding;
    if (!nativeLabelChanged && !nativePaddingChanged && label === active.label
      && item.width === active.width && item.IsExSpell === active.extra) return;
    item.label = label;
    fitLabel(item, active.originalPadding);
    Object.assign(active, { label, width: item.width, extra: item.IsExSpell, appliedPadding: item._labelPadding?.join(',') });
  }

  function removeTag(ui, tag) {
    tags.delete(ui);
    if (!ui.destroyed && !ui.stateContainer?.destroyed && ui.seatStateDict?.get(tag.state)) {
      tag.state.Opened = false;
      ui.updateSeatState(tag.state);
    } else if (!tag.node?.destroyed) tag.node?.destroy();
  }

  function clear() {
    clearButton();
    for (const [ui, tag] of tags) removeTag(ui, tag);
  }

  function update(scene, self, enabled) {
    useScene(scene);
    const ownSeat = nativeSeat(self);
    if (!enabled || !ownSeat) { clear(); return; }
    updateButton(self, ownSeat);
    const displayed = new Set();
    for (const ui of getSeats(scene)) {
      const seat = nativeSeat(ui), parent = ui.stateContainer;
      if (!seat || seat === ownSeat || seat.IsDead || ui.destroyed || ui.visible === false || !nativeSeatOccupied(ui)
        || !parent || parent.destroyed || parent.visible === false
        || typeof ui.updateSeatState !== 'function' || typeof ui.seatStateDict?.get !== 'function') continue;
      const skill = read(() => seat.GetGeneralSkill?.(JIYU));
      const records = recordsFor(seat, skill);
      if (!skill || skill.IsHideOnSeat || (skill.SkillCard && read(() => seat.GeneralIsFaceUp(skill.SkillCard)) === false)) continue;
      const label = recordLabel(records);
      if (!label) continue;
      displayed.add(ui);

      let tag = tags.get(ui);
      if (tag && (tag.seat !== seat || tag.parent !== parent)) { removeTag(ui, tag); tag = null; }
      if (!tag) {
        // The seat UI owns this text marker and positions it with its ordinary
        // status labels. Keep it out of the seat model and skill state events.
        const state = { ID: JIYU, NeedLayout: true, Opened: true, Close() { this.Opened = false; } };
        tag = { seat, parent, state };
        tags.set(ui, tag);
      }
      const text = `济宇 ${label}`;
      if (tag.state.ShowText !== text || tag.node?.parent !== parent || tag.node.destroyed) {
        tag.state.ShowText = text;
        ui.updateSeatState(tag.state);
        tag.node = ui.seatStateDict.get(tag.state);
        if (tag.node) tag.node.mouseEnabled = false;
      }
      const node = tag.node;
      const available = parent.width - node?.x - 2;
      if (available > 0 && node.width > 0) {
        const scale = Math.min(1, available / node.width);
        if (node.scaleX !== scale) node.scale(scale, scale);
      }
    }
    for (const [ui, tag] of tags) if (!displayed.has(ui)) removeTag(ui, tag);
  }
  return { update, clear, reset, observe, restoreFrame };
}
