import { read } from '@toolbox/src/shared/safe-read.js';

function visibilityDescriptor(node) {
  for (let owner = node; owner; owner = Object.getPrototypeOf(owner)) {
    const descriptor = Object.getOwnPropertyDescriptor(owner, 'visible');
    if (descriptor) return descriptor;
  }
}

function hideView(node) {
  const original = visibilityDescriptor(node);
  const own = Object.getOwnPropertyDescriptor(node, 'visible');
  if (!original || own?.configurable === false || (original.get && !original.set)
      || ('value' in original && !original.writable)) return null;
  let requested = node.visible, active = true, writing = false;
  if (typeof requested !== 'boolean') return null;

  function nativeWrite(value) {
    if (!original.set) return;
    writing = true;
    try { Reflect.apply(original.set, node, [value]); }
    finally { writing = false; }
  }

  function get() {
    // Laya compares current visibility within the setter before repainting.
    if (writing && original.get) return Reflect.apply(original.get, this, []);
    return active ? false : requested;
  }

  function set(value) {
    requested = value;
    nativeWrite(active ? false : value);
  }

  function restore() {
    active = false;
    const current = Object.getOwnPropertyDescriptor(node, 'visible');
    if (current?.get === get && current.set === set) {
      if (own) Object.defineProperty(node, 'visible', 'value' in own ? { ...own, value: requested } : own);
      else delete node.visible;
    }
    if (!node.destroyed) {
      if (original.set) nativeWrite(requested);
      else if (!own && !Object.hasOwn(node, 'visible')) node.visible = requested;
    }
  }

  Object.defineProperty(node, 'visible', { get, set, configurable: true, enumerable: own?.enumerable ?? false });
  try { nativeWrite(false); }
  catch (error) { read(restore); throw error; }
  return restore;
}

export function installEdict(runtime) {
  const { window } = runtime;
  let lease = null, disposed = false;

  function findView(scene) {
    const ModeScene = runtime.classes?.ModeScene;
    if (!scene || scene.destroyed || (scene.SceneName !== 'ModeScene'
        && !(typeof ModeScene === 'function' && scene instanceof ModeScene))) return null;
    // The hall creates this node in its shared overlay layer. The chat window
    // receives the same message separately, so mask only this specific view.
    const view = scene.mainUI?.leftBottom?.superZlView;
    return view && !view.destroyed && view.zlTxt && view.closeBtn
      && typeof view.SetData === 'function' && typeof view.Show === 'function' ? view : null;
  }

  function sync(scene = runtime.scene()) {
    if (disposed) return;
    const view = runtime.enabled('blockEdict') ? read(() => findView(scene)) : null;
    if (lease?.view === view) return;
    if (lease) read(lease.restore);
    const restore = view ? read(() => hideView(view)) : null;
    lease = restore ? { view, restore } : null;
  }

  runtime.patch(runtime.classes?.ModeScene?.prototype, 'createChildren', original => function (...args) {
    const result = Reflect.apply(original, this, args);
    sync(this);
    return result;
  });
  runtime.on(runtime.dispatcher, 'EXECUTE_SWITCH_SCENE', () => window.queueMicrotask(() => sync()));
  runtime.onSettings(key => { if (key === 'blockEdict' || key === undefined) sync(); });
  const timer = window.setInterval(sync, 750);
  runtime.cleanup(() => {
    disposed = true;
    window.clearInterval(timer);
    if (lease) read(lease.restore);
    lease = null;
  });
  sync();
}
