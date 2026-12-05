const DOUBLE_MS = 300;
const HOLD_MS = 450;
const MOVE_SLOP = 10;
const DOUBLE_SLOP = 16;

function pointer(event, stage) {
  const native = event?.nativeEvent;
  return {
    type: native?.type?.startsWith('touch') ? 'touch' : 'mouse',
    id: event?.touchId ?? 0,
    x: event?.stageX ?? stage.mouseX,
    y: event?.stageY ?? stage.mouseY,
  };
}

const samePointer = (a, b) => a.type === b.type && a.id === b.id;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function contains(parent, node) {
  for (; node; node = node.parent) if (node === parent) return true;
  return false;
}

// Laya invokes CLICK before DOUBLE_CLICK and pairs clicks by time across the
// stage. Defer only the exact native node CLICK binding so a real single still
// reaches it, while the separate programmatic/video continuation stays intact.
export function createNodeGestures(runtime, toggle) {
  const { window } = runtime, { stage, Event } = window.Laya;
  const entries = new Map();
  let press = null, multiTouch = false;

  function live(entry) {
    return entries.get(entry.node) === entry && !entry.node.destroyed && entry.node.visible !== false
      && runtime.enabled('shanheNodes') && runtime.scene() === entry.scene;
  }

  function cancelSingle(entry) {
    if (!entry.pending) return;
    window.clearTimeout(entry.pending.timer);
    entry.pending = null;
  }

  function handleSingle(entry) {
    cancelSingle(entry);
    if (live(entry) && !(entry.enabledForPreview && entry.node.HasEvent === false)) entry.nativeClick?.call(entry.node);
  }

  function cancelPress() {
    if (!press) return;
    window.clearTimeout(press.timer);
    press.canceled = true;
    if (press.candidate && press.entry.pending === press.candidate) cancelSingle(press.entry);
  }

  function cancelAll() {
    cancelPress();
    for (const entry of entries.values()) cancelSingle(entry);
  }

  function start(entry, event) {
    if (!live(entry)) return;
    const position = pointer(event, stage);
    if (event?.nativeEvent?.touches?.length > 1 || press && !press.released && !samePointer(press.position, position)) {
      multiTouch = true;
      cancelAll();
      return;
    }
    if (multiTouch) return;
    const pending = entry.pending;
    if (press && !press.released) cancelPress();
    // Keep a first tap pending if the second press is already in progress.
    // Separate touch taps have different IDs, so compare their device type.
    const candidate = pending && entry.pending === pending && pending.position.type === position.type
      && distance(pending.position, position) <= DOUBLE_SLOP && window.performance.now() - pending.at <= DOUBLE_MS ? pending : null;
    if (candidate) window.clearTimeout(candidate.timer);
    const active = press = { entry, position, candidate, released: false, canceled: false, held: false, clicked: false };
    active.timer = window.setTimeout(() => {
      if (press !== active || active.released || active.canceled || multiTouch || !live(entry)) return;
      active.held = true;
      cancelSingle(entry);
      toggle(entry.node);
    }, HOLD_MS);
  }

  function move(event) {
    if (!press || press.released || press.held || press.canceled) return;
    const position = pointer(event, stage);
    if (samePointer(press.position, position) && distance(press.position, position) > MOVE_SLOP) cancelPress();
  }

  function release(event) {
    if (!press || press.released || !samePointer(press.position, pointer(event, stage))) return;
    const ended = press;
    move(event);
    if ((event?.target && !contains(ended.entry.node, event.target)) || event?.nativeEvent?.type === 'touchcancel') cancelPress();
    ended.released = true;
    window.clearTimeout(ended.timer);
    // The engine synchronously dispatches CLICK after MOUSE_UP. Preserve the
    // cancellation/long-press flag through that click, even if the target moved.
    window.queueMicrotask(() => {
      if (!ended.clicked && ended.candidate && ended.entry.pending === ended.candidate) cancelSingle(ended.entry);
      if (press === ended) press = null;
    });
  }

  function click(entry, event) {
    if (!live(entry)) return;
    if (multiTouch || event?.nativeEvent?.type === 'touchcancel') { event?.stopPropagation?.(); return; }
    const position = pointer(event, stage);
    const active = press?.entry === entry && samePointer(press.position, position) ? press : null;
    if (!active) {
      // Preserve native synthetic click events that were never a pointer gesture.
      if (!(entry.enabledForPreview && entry.node.HasEvent === false)) entry.nativeClick?.call(entry.node);
      return;
    }
    if (!active.released) release(event);
    active.clicked = true;
    if (active.held || active.canceled) { event?.stopPropagation?.(); return; }
    const pending = entry.pending, at = window.performance.now();
    if (pending && pending.position.type === position.type && distance(pending.position, position) <= DOUBLE_SLOP
        && (pending === active.candidate || at - pending.at <= DOUBLE_MS)) {
      cancelSingle(entry);
      event?.stopPropagation?.();
      toggle(entry.node);
      return;
    }
    if (pending) handleSingle(entry);
    entry.pending = { at, position, timer: window.setTimeout(() => handleSingle(entry), DOUBLE_MS) };
    if (!entry.nativeClick) event?.stopPropagation?.();
  }

  function detach(entry) {
    if (press?.entry === entry) { cancelPress(); press = null; }
    cancelSingle(entry);
    entry.off.forEach(off => off());
    if (entry.nativeClick && !entry.node.destroyed) {
      entry.node.on(Event.CLICK, entry.node, entry.nativeClick);
      if (entry.enabledForPreview && entry.node.HasEvent === false) entry.node.mouseEnabled = false;
    }
    entries.delete(entry.node);
  }

  function bind(node, scene) {
    const nativeClick = node.onClickCity ?? node.onRaidItemClick;
    if (typeof nativeClick === 'function') {
      const handlers = node._events?.[Event.CLICK];
      if (!(Array.isArray(handlers) ? handlers : [handlers]).some(handler => handler?.caller === node && handler.method === nativeClick)) return;
      node.off(Event.CLICK, node, nativeClick);
    }
    const entry = { node, scene, nativeClick: typeof nativeClick === 'function' ? nativeClick : null, pending: null };
    entry.off = [
      runtime.on(node, Event.MOUSE_DOWN, event => start(entry, event)),
      runtime.on(node, Event.MOUSE_UP, release),
      runtime.on(node, Event.CLICK, event => click(entry, event)),
    ];
    entries.set(node, entry);
  }

  function clear() {
    cancelAll();
    press = null;
    multiTouch = false;
    for (const entry of entries.values()) detach(entry);
  }

  function onTouchStart(event) {
    if (!(event.touches?.length > 1)) return;
    multiTouch = true;
    cancelAll();
  }

  function onTouchEnd(event) {
    if (event.type === 'touchcancel') cancelAll();
    if (!event.touches?.length) window.setTimeout(() => {
      multiTouch = false;
      if (press?.canceled) press = null;
    }, 0);
  }

  function onBlur() { cancelAll(); press = null; multiTouch = false; }
  function onMouseExit(event) {
    if (press?.position.type === 'mouse' && event.target?.nodeName === 'CANVAS') cancelPress();
  }
  function onMouseEnd() {
    const ended = press;
    // A DOM capture callback can reach a microtask checkpoint before Laya's
    // canvas callback. Defer through the browser dispatch, not just this callback.
    window.setTimeout(() => {
      if (ended && press === ended && !ended.released && ended.position.type === 'mouse') {
        cancelPress(); press = null;
      }
    }, 0);
  }
  const browserEvents = [['touchstart', onTouchStart], ['touchend', onTouchEnd], ['touchcancel', onTouchEnd],
    ['mouseout', onMouseExit], ['mouseup', onMouseEnd], ['blur', onBlur]];
  for (const [type, handler] of browserEvents) window.addEventListener(type, handler, { capture: true, passive: true });
  runtime.on(stage, Event.MOUSE_MOVE, move);
  runtime.on(stage, Event.MOUSE_UP, release);
  runtime.on(stage, Event.MOUSE_OUT, event => { if (event?.target === stage) cancelPress(); });
  runtime.cleanup(() => {
    clear();
    for (const [type, handler] of browserEvents) window.removeEventListener(type, handler, true);
  });

  return { sync(cities) {
    const scene = runtime.scene();
    const active = new Set(cities.filter(node => typeof node?.on === 'function' && typeof node?.off === 'function'
      && !node.destroyed));
    for (const entry of entries.values()) if (entry.scene !== scene || !active.has(entry.node)) detach(entry);
    for (const node of active) {
      if (!entries.has(node)) bind(node, scene);
      const entry = entries.get(node);
      // City.SetGray reapplies this flag each time the native chapter updates.
      if (entry?.nativeClick && node.HasEvent === false && node.mouseEnabled === false) {
        entry.enabledForPreview = true;
        node.mouseEnabled = true;
      }
    }
  }, clear };
}
