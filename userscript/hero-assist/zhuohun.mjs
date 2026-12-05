import { nativeSeat, nativeSeatId } from '@toolbox/src/core/seat.js';
import { read } from '@toolbox/src/shared/safe-read.js';

const ZHUOHUN = 3870;
const hpLimit = (max, band) => Math.floor(band * max / 3);
const colorOf = (hp, max) => hp <= hpLimit(max, 1) ? 1 : hp <= hpLimit(max, 2) ? 2 : 3;
const validHp = (hp, max) => Number.isFinite(hp) && Number.isFinite(max) && max > 0;
const thresholds = [
  { name: 'yellow', color: '#ffe4a3', band: 2 },
  { name: 'red', color: '#ffbab5', band: 1 },
];
const TAG_HEIGHT = 16;
const TAG_FONT = 14;
const TAG_BACKGROUND = '#1c1619';
const clamp = (value, low, high) => Math.max(low, Math.min(value, high));

function setHealth(record, hp, max, changed = true) {
  const color = colorOf(hp, max);
  if (changed && record.color !== color) record.seen |= 1 << color;
  Object.assign(record, { hp, max, color });
}

function screenScale(stage) {
  const matrix = stage?._canvasTransform;
  if (!matrix) return 1;
  const x = (stage.clientScaleX || 1) * Math.hypot(matrix.a, matrix.b);
  const y = (stage.clientScaleY || 1) * Math.hypot(matrix.c, matrix.d);
  const scale = Math.min(x, y);
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

function topDownPips(bar, pips) {
  const first = pips[0], last = pips[pips.length - 1];
  if (pips.length > 1 && first && last) {
    for (const key of ['renderY', 'y']) {
      const a = first[key], b = last[key];
      if (Number.isFinite(a) && Number.isFinite(b) && a !== b) return a < b;
    }
  }
  return !bar.gradeHpBg;
}

function createMarks(L, bar) {
  const { render } = bar;
  const root = new L.Sprite();
  Object.assign(root, { name: 'sgs-play-assist-zhuohun', zOrder: 999, mouseEnabled: false, mouseThrough: true });
  render.addChild(root);
  const labels = thresholds.map(({ name, color }) => {
    const plate = new L.Sprite(), background = new L.Sprite(), text = new L.Text();
    Object.assign(plate, { name, mouseEnabled: false, mouseThrough: true });
    Object.assign(background, { alpha: .88, mouseEnabled: false, mouseThrough: true });
    Object.assign(text, { color, font: 'Arial', fontSize: TAG_FONT, bold: true, align: 'center',
      valign: 'middle', mouseEnabled: false, mouseThrough: true });
    plate.addChild(background);
    plate.addChild(text);
    root.addChild(plate);
    return { plate, background, text };
  });
  let lastWidth;
  return { root, bar, render, update(record, viewportScale, host, compact) {
    const { width: stageWidth, height: stageHeight } = L.stage;
    const hostWidth = host.width || bar.width || 28, hostHeight = host.height || bar.height || 106;
    const sx = Math.abs(render.globalScaleX || 1), sy = Math.abs(render.globalScaleY || 1);
    const scale = clamp(Math.max(Math.min(host.renderScaleX * sx, host.renderScaleY * sy), .93 / viewportScale),
      1, 26 / TAG_HEIGHT);
    const width = 26 + (String(hpLimit(record.max, 2)).length - 1) * 8;
    const w = width * scale, h = TAG_HEIGHT * scale, gap = h + 1;
    const left = render.localToGlobal(new L.Point(host.renderX, host.renderY));
    const right = render.localToGlobal(new L.Point(host.renderX + hostWidth * host.renderScaleX, host.renderY));
    const preferred = left.x - w - 2;
    const x = clamp(preferred < 4 ? right.x + 2 : preferred, 4, stageWidth - w - 4);
    const origin = render.globalToLocal(new L.Point(x, 0));
    root.pos(origin.x, origin.y);
    root.scale(scale / sx, scale / sy);
    const pips = bar.bloodArr ?? [];
    const topDown = !compact && topDownPips(bar, pips), halfPips = pips.length === 2 * record.max;
    // The remake's numbered bar uses a single 24px pip at local y=35.
    // Keep both labels around that center even when the pip is detached.
    const compactY = host.renderY + hostHeight * (bar.gradeHpBg ? .53 : 47 / 106) * host.renderScaleY;
    const compactCenter = compact ? render.localToGlobal(new L.Point(host.renderX, compactY)).y : 0;
    const positions = [];
    for (let i = 0; i < labels.length; i++) {
      const { band } = thresholds[i], { plate, background, text } = labels[i];
      const limit = hpLimit(record.max, band);
      const index = halfPips ? (topDown ? 2 * (record.max - limit) : 2 * (limit - 1))
        : (topDown ? pips.length - limit : limit - 1);
      const pip = pips[index];
      plate.visible = limit > 0 && (compact || !!pip);
      if (!plate.visible) continue;
      let y;
      if (compact) {
        y = compactCenter + (hpLimit(record.max, 1) > 0 ? (i - .5) * gap : 0);
      } else {
        const pipY = Number.isFinite(pip.renderY) ? pip.renderY : host.renderY + (pip.y || 0) * host.renderScaleY;
        const center = pipY + (pip.height || 24) * (pip.renderScaleY || host.renderScaleY) / 2;
        y = render.localToGlobal(new L.Point(host.renderX, center)).y;
      }
      const state = record.seen & (1 << band) ? '✓' : record.complete ? '' : '?';
      const value = String(limit) + state;
      if (lastWidth !== width || text.width !== width) {
        plate.size(width, TAG_HEIGHT);
        text.size(width, TAG_HEIGHT);
        background.graphics.clear();
        background.graphics.drawRect(0, 0, width, TAG_HEIGHT, TAG_BACKGROUND);
      }
      if (text.text !== value) text.text = value;
      positions.push({ plate, y });
    }
    lastWidth = width;
    if (positions.length === 2) {
      const [top, bottom] = positions;
      const middle = (top.y + bottom.y) / 2;
      top.y = clamp(Math.min(top.y, middle - gap / 2), 2 + h / 2, stageHeight - 2 - h / 2 - gap);
      bottom.y = clamp(bottom.y, top.y + gap, stageHeight - 2 - h / 2);
    } else if (positions.length) {
      positions[0].y = clamp(positions[0].y, 2 + h / 2, stageHeight - 2 - h / 2);
    }
    for (const { plate, y } of positions) plate.pos(0, (y - h / 2) / scale);
  }, dispose() { if (!root.destroyed) root.destroy(true); } };
}

export function createZhuohunDisplay(window) {
  const records = new Map(), displays = new Map();
  let turn = null;
  function hide() {
    for (const display of displays.values()) display.dispose();
    displays.clear();
  }
  function clear() { hide(); records.clear(); turn = null; }
  function reconcileModel(model, value, effective) {
    if (model.last === value) return effective;
    model.last = value;

    // Match echoes in packet order, including repeated values.
    const echo = model.pending.indexOf(value);
    if (echo !== -1) {
      model.pending.splice(0, echo + 1);
      return effective;
    }
    model.pending.length = 0;
    return value;
  }

  function sample(ui, complete = false) {
    const seatId = nativeSeatId(ui), seat = nativeSeat(ui);
    const hp = seat?.Hp, max = seat?.MaxHp;
    if (seatId === undefined || !validHp(hp, max)) return;
    const before = records.get(seatId);
    if (before?.seat !== seat) {
      const record = {
        seat, hp, max, color: colorOf(hp, max), seen: 0, complete,
        modelHp: { last: hp, pending: [] },
        modelMax: { last: max, pending: [] },
      };
      records.set(seatId, record);
      return record;
    }
    const nextHp = reconcileModel(before.modelHp, hp, before.hp);
    const nextMax = reconcileModel(before.modelMax, max, before.max);
    if (nextHp !== before.hp || nextMax !== before.max) setHealth(before, nextHp, nextMax);
    return before;
  }
  function ownsSkill(self) {
    return read(() => nativeSeat(self).HasSkill(ZHUOHUN)) === true
      || self?.skillItems?.some(item => Number(item.Skill?.SkillId ?? item.Skill?.ID) === ZHUOHUN);
  }
  function ownTurn(self) {
    const seat = nativeSeat(self);
    if (!seat) return false;
    // A new turn notification can arrive before the old seat's flags are cleared.
    if (turn && turn.seatId !== nativeSeatId(self)) return false;
    if (seat.InOwnRound2 === true || seat.InOwnRound === true) return true;
    if (turn) return seat.RoundState !== 255;
    const current = window.GameContext?.CurrentRoundPlayerSeat;
    return current == null ? seat.IsOutOfRound === false : current === seat;
  }
  return { hide, clear,
    startTurn(seats, seatId, count, resumed = false, phase = count == null) {
      if (!Number.isInteger(seatId) || seatId < 0 || seatId >= 255) return;
      if (turn?.seatId === seatId && (phase ? !turn.phaseSeen || resumed : turn.count == null || turn.count === count)) {
        turn.phaseSeen ||= phase; turn.count ??= count;
        if (resumed) for (const record of records.values()) record.complete = false;
        return;
      }
      turn = { seatId, count, phaseSeen: phase };
      records.clear();
      for (const ui of seats) sample(ui, !resumed);
    },
    observe({ SeatID: seatId, HP: value, isMaxHp, isSync, isSend }, self, seats) {
      if (isSend || !ownTurn(self) || !ownsSkill(self)) return;
      const ui = seats.find(candidate => nativeSeatId(candidate) === seatId);
      if (!ui || !Number.isFinite(value)) return;
      const seat = nativeSeat(ui), prior = records.get(seatId);
      const record = prior?.seat === seat ? prior : sample(ui);
      if (!record) return;
      const hp = isMaxHp ? record.hp : value, max = isMaxHp ? value : record.max;
      if (!validHp(hp, max)) return;
      const model = isMaxHp ? record.modelMax : record.modelHp;
      const applied = isMaxHp ? record.max : record.hp;
      if (value !== applied) model.pending.push(value);
      setHealth(record, hp, max, !isSync);
    },
    update(self, seats, enabled) {
      const L = window.Laya;
      if (!enabled || !L?.stage || !L.Sprite || !L.Text || !L.Point || !ownsSkill(self) || !ownTurn(self)) {
        hide();
        return;
      }
      const viewportScale = screenScale(L.stage);
      const displayed = new Set();
      for (const ui of seats) {
        const seat = nativeSeat(ui), bar = ui.hpbarManager;
        if (!seat || ui.destroyed || seat.IsDead || seat.IsFull === false || seat.IsNameless) continue;
        const record = sample(ui), host = bar?.gradeHpBg ?? bar, render = bar?.render;
        const compact = bar?.IsShowNumberHp === true || bar?.bloodTxt?.visible === true || bar?.bloodText?.visible === true;
        if (!record || record.max < 2 || !host || bar.MaxValue !== record.max
          || bar.isHide === true || bar.visible === false || !render?.addChild || render.destroyed
          || host.visible === false || host.renderVisible === false
          || !Number.isFinite(host.renderX) || !Number.isFinite(host.renderY)
          || !(host.renderScaleX > 0 && host.renderScaleY > 0) || !(compact || bar.bloodArr?.length > 0)) continue;
        let display = displays.get(ui);
        if (display?.bar !== bar || display.render !== render || display.root.destroyed) {
          display?.dispose();
          display = createMarks(L, bar);
          displays.set(ui, display);
        }
        display.update(record, viewportScale, host, compact);
        displayed.add(ui);
      }
      for (const [ui, display] of displays) if (!displayed.has(ui)) { display.dispose(); displays.delete(ui); }
    },
  };
}
