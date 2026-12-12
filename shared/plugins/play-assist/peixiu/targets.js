export function targetSeats({ gameContext, scene, seat }) {
  let seats = gameContext?.Seats ?? scene.gameManager?.Seats;
  if (!Array.isArray(seats) || !seats.length) {
    const uis = scene.seatContainer?.seatUIs ?? scene.seatUIs;
    seats = uis?.map(ui => ui?.Seat ?? ui?.seat);
    if (!seats?.some(other => other && other !== seat)) return null;
  }
  return [...new Set([seat, ...seats])].filter(other => other && !other.IsDead && other.IsLegalOperable !== false);
}

// Native checks write the reason shown on the portrait. Preserve seat identity
// for distance and skill checks and put that hint back even on an exception.
function allows(seat, check) {
  const reason = seat.UnSelectReason;
  try { return check() !== false; }
  finally { if (seat.UnSelectReason !== reason) seat.UnSelectReason = reason; }
}

function probeSelector(skill) {
  const native = skill.TargetSelector;
  if (typeof native?.IsAllowSeat !== 'function') return null;
  // The skill (including Weimu's collateral check) reads back its own selector.
  // Keep both sides of that link local. Never call AddTarget, which selects
  // the seat on the real table and fires the game's selection events.
  const selector = Object.assign(Object.create(native), {
    targets: [], cudntSelecttargetsInRange: [], context: null, fixTookSeatId: -1, tookSeat: null,
  });
  selector.skill = Object.create(skill, { targetSelector: { value: selector } });
  selector.InitSelect?.();
  return selector;
}

export function hasTrickTarget(card, name, seats, self) {
  const skill = card.FirstSkill;
  if (!skill || !(card.IsJinNangCard || skill.IsJinNang || card.Type === 1)) return true;
  if ((skill.CanRecast || skill.FeaturesReset) && skill.ResetState === 0) return true;
  // These two tricks affect opponents automatically, with no manual selector.
  if (name === '南蛮入侵' || name === '万箭齐发') {
    return seats.some(seat => seat !== self && allows(seat, () =>
      self.getCanSelectAsTarget?.(skill, seat) !== false && seat.IsInvisibleRelativeTo?.(skill) !== true));
  }
  const collateral = name === '借刀杀人' || skill.ID === 14;
  if (!collateral && skill.TargetCountMin !== 1) return true;
  const selector = probeSelector(skill);
  if (!selector) return true;
  const legal = seat => allows(seat, () => selector.IsAllowSeat(seat));
  if (!collateral) return seats.some(legal);
  return seats.some(holder => {
    if (holder === self || !legal(holder)) return false;
    selector.targets.push(holder);
    selector.tookSeat = holder;
    const pair = seats.some(victim => victim !== holder && legal(victim));
    selector.targets.pop();
    selector.tookSeat = null;
    return pair;
  });
}
