export function panelViewport(window) {
  const view = window.visualViewport;
  if (view?.width > 0 && view.height > 0) return {
    left: view.offsetLeft, top: view.offsetTop,
    right: view.offsetLeft + view.width, bottom: view.offsetTop + view.height,
  };
  return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
}

export function panelFits(rect, viewport) {
  const tolerance = 0.5;
  return rect.right > rect.left && rect.bottom > rect.top
    && rect.left >= viewport.left - tolerance && rect.top >= viewport.top - tolerance
    && rect.right <= viewport.right + tolerance && rect.bottom <= viewport.bottom + tolerance;
}

export const SMALL_VIEWPORT_MESSAGE = '你的分辨率太小，已经隐藏部分面板';

export function reportPanelOverflow(ctx) {
  const report = ctx.ui?.registerViewportWarning?.();
  if (report) { ctx.scope.add(() => report(false)); return report; }
  let hidden = false, dismiss;
  function update(next) {
    if (hidden === next) return;
    hidden = next;
    if (hidden) dismiss = ctx.notify?.(SMALL_VIEWPORT_MESSAGE, { position: 'top' });
    else { if (typeof dismiss === 'function') dismiss(); dismiss = undefined; }
  }
  ctx.scope.add(() => update(false));
  return update;
}
