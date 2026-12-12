import { field, read } from '../../shared/info-runtime.js';
import { nativeSeat, nativeSeatId, nativeSeatOccupied } from '../../core/seat.js';

const JIYU = 7178;
const UPDATE_ZHU_GENERAL = 1;
// JiYuXin keeps the first seven fields of the native skill update in this order.
const RECORD_LABELS = ['♥', '♦', '♠', '♣', '基', '锦', '装'];

function validRecords(records) {
  return Array.isArray(records) && records.length === RECORD_LABELS.length
    && RECORD_LABELS.every((_, index) => Number.isInteger(records[index]) && records[index] >= 0);
}

function recordLabel(records) {
  return validRecords(records) ? RECORD_LABELS.filter((_, index) => records[index] > 0).join('\u2009') : '';
}

export function createJiyuDisplay(game, getSeats, { portraitState = false } = {}) {
  const tags = new Map();
  let recordScene, synced = new WeakMap();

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

  function removeTag(ui, tag) {
    tags.delete(ui);
    if (!ui.destroyed && !ui.stateContainer?.destroyed && ui.seatStateDict?.get(tag.state)) {
      tag.state.Opened = false;
      ui.updateSeatState(tag.state);
    } else if (!tag.node?.destroyed) tag.node?.destroy();
  }

  function clear() {
    for (const [ui, tag] of tags) removeTag(ui, tag);
  }

  function update(scene, self, enabled) {
    useScene(scene);
    const ownSeat = nativeSeat(self);
    if (!enabled || !ownSeat) { clear(); return; }
    const displayed = new Set();
    for (const ui of getSeats(scene)) {
      const seat = nativeSeat(ui), parent = ui.stateContainer, own = ui === self;
      if (!seat || (!own && seat === ownSeat) || seat.IsDead || ui.destroyed || ui.visible === false || !nativeSeatOccupied(ui)
        || !parent || parent.destroyed || parent.visible === false
        || typeof ui.updateSeatState !== 'function' || typeof ui.seatStateDict?.get !== 'function') continue;
      const skill = read(() => seat.GetGeneralSkill?.(JIYU));
      if (!own && (skill?.IsHideOnSeat
        || (skill?.SkillCard && read(() => seat.GeneralIsFaceUp(skill.SkillCard)) === false))) continue;
      const buttonSkill = own ? self.skillItems?.find(node => node && !node.destroyed && node.visible !== false
        && Number(node.Skill?.SkillId ?? node.Skill?.ID) === JIYU)?.Skill : undefined;
      if (!skill && !buttonSkill) continue;
      const records = recordsFor(seat, skill, buttonSkill);
      const label = recordLabel(records);
      if (!label) continue;
      displayed.add(ui);

      let tag = tags.get(ui);
      if (tag && (tag.seat !== seat || tag.parent !== parent)) { removeTag(ui, tag); tag = null; }
      if (!tag) {
        // The seat UI owns this text marker and positions it with its ordinary
        // status labels. Keep it out of the seat model and skill state events.
        // The local seat forwards only states marked for the main portrait.
        const state = { ID: JIYU, UpdateGeneral: UPDATE_ZHU_GENERAL, IsSeatState: portraitState, NeedLayout: true, Opened: true,
          Close() { this.Opened = false; } };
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
