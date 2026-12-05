
function visible(node, stage) {
  const seen = new Set();
  for (let current = node; current; current = current.parent) {
    if (seen.has(current) || seen.size >= 64 || current.destroyed || current.visible === false || current._visible === false || current.alpha === 0 || current.scaleX === 0 || current.scaleY === 0) return false;
    if (current === stage) return true;
    seen.add(current);
  }
  return false;
}

function tweenRemaining(timer) {
  const total = timer.TotalTime, progress = timer.tweenPos;
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(progress)) return NaN;
  return total - total * Math.min(1, Math.max(0, progress));
}

function countdownTime(timer, stage, poker) {
  const reserve = timer.reserveTime;
  const hasReserve = Number.isFinite(reserve) && reserve > 0 && visible(timer.reserveTimeBar, stage);
  if (hasReserve && timer.onReserveTime === true) {
    // The native bar pauses its tween while the yellow-bar intro plays.
    const seconds = timer.countTween ? Math.min(reserve, tweenRemaining(timer))
      : visible(timer.skeleton, stage) ? reserve : 0;
    return { main: 0, reserve: seconds };
  }
  if (!timer.countTween) return null;
  // Poker's active bar accounts for time that elapsed before the tween started.
  const remaining = poker && typeof timer.onReserveTime === 'boolean' ? tweenRemaining(timer) : NaN;
  const main = Number.isFinite(remaining) ? remaining : Number(timer.RemainValue);
  return { main, reserve: hasReserve ? reserve : 0 };
}

export function createCountdowns(ctx) {
  const labels = new Map(), { window } = ctx, theme = ctx.ui.nativeTheme;
  let releaseTheme = null;
  function paint(palette = theme.palette) {
    for (const { label, urgent } of labels.values()) if (!label.destroyed) {
      label.strokeColor = palette.bg;
      label.color = urgent ? palette.danger : palette.text;
    }
  }
  function clear() {
    releaseTheme?.(); releaseTheme = null;
    for (const { label } of labels.values()) if (!label.destroyed) label.destroy(true);
    labels.clear();
  }
  return {
    clear, dispose: clear,
    update(seats, enabled, { poker = false, selectionTimer } = {}) {
      if (!enabled) { clear(); return; }
      const timers = new Set(), laya = window.Laya ?? window.laya;
      for (const owner of seats) {
        const timer = owner?.countdownTimer ?? owner?.otherTopManager?.countdownTimer;
        if (timer) timers.add(timer);
      }
      if (selectionTimer) timers.add(selectionTimer);
      if (selectionTimer === undefined) {
        // The native WindowLayer contains the selection windows. Keep the
        // broader search for older clients without an identifiable layer.
        const stage = laya?.stage;
        const roots = stage?._children || [];
        const namedLayer = stage?.getChildByName?.('WindowLayer');
        const windows = namedLayer ? [namedLayer] : roots.filter(owner => owner?.layerOrder === 4 || owner?.LayerOrder === 4 || owner?.name === 'WindowLayer');
        const queue = (windows.length ? windows : roots).slice(0, 512), visited = new Set();
        for (let i = 0; i < queue.length && i < 512; i++) {
          const owner = queue[i];
          if (!owner || visited.has(owner) || !visible(owner, laya.stage) || owner.layerOrder === 2 || owner.LayerOrder === 2) continue;
          visited.add(owner);
          if (owner.countdownTimer?.parent) timers.add(owner.countdownTimer);
          if (Array.isArray(owner._children) && queue.length < 512) queue.push(...owner._children.slice(0, 512 - queue.length));
        }
      }
      const active = new Set();
      for (const timer of timers) {
        // Rqi.Stop() clears countTween but leaves RemainValue unchanged.
        // A positive cached number alone does not mean a countdown is running.
        if (!visible(timer, laya?.stage) || !Number.isFinite(timer.width) || timer.width <= 0 || !Number.isFinite(timer.height) || timer.height <= 0) continue;
        const time = countdownTime(timer, laya.stage, poker);
        if (!time) continue;
        const main = Math.max(0, time.main), seconds = main + time.reserve;
        if (!Number.isFinite(seconds) || seconds <= 0) continue;
        const text = time.reserve > 0 ? `${Math.ceil(main)}+${Math.ceil(time.reserve)}` : String(Math.ceil(main));
        if (timer.parent && typeof timer.addChild === 'function' && typeof laya?.Text === 'function') {
          let label = labels.get(timer)?.label;
          if (!label || label.destroyed) {
            label = new laya.Text(); label.name = 'sgs-toolbox-countdown'; label.font = 'Microsoft YaHei';
            label.fontSize = 13; label.bold = true; label.stroke = 2;
            label.align = 'center'; label.valign = 'middle'; label.mouseEnabled = false; label.zOrder = 100;
            label.size(64, 20); timer.addChild(label);
          }
          if (label.parent !== timer) timer.addChild(label);
          label.visible = true;
          label.text = text;
          label.pos((timer.width - label.width) / 2, (timer.height - label.height) / 2);
          labels.set(timer, { label, urgent: seconds < 5 });
          active.add(timer);
        }
      }
      for (const [timer, { label }] of labels) if (!active.has(timer)) {
        if (!label.destroyed) label.destroy(true); labels.delete(timer);
      }
      if (labels.size && !releaseTheme) releaseTheme = theme.watch(paint);
      else if (!labels.size) { releaseTheme?.(); releaseTheme = null; }
      paint();
    },
  };
}
