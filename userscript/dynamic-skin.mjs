import { convertSpine36Skin, setupPoseBounds } from './spine36-to-40.mjs';

const portraitLayers = ['skinTex', 'skinBigSps', 'spineSkeleon', 'skeleton', 'skeletonBg', 'skeletonTop', 'tempStaticSkin'];
const mountName = 'sgs-remake-dynamic-skin';
const hiddenLayers = new WeakMap();

function status(ok, stage, error, info) {
  return { ok, stage, error: error ? String(error?.message ?? error) : '', info: info ?? {} };
}

function localTestUrl(value) {
  let url;
  try { if (typeof value === 'string' && value.length <= 1024) url = new URL(value); } catch { return null; }
  if (!url || url.username || url.password || url.hash) return null;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return null;
  return url.href;
}

function frameOf(avatar) {
  const clip = avatar.scrollRect;
  const { x = 0, y = 0, width = avatar.width, height = avatar.height } = clip ?? {};
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return { x, y, width, height, fullWidth: Math.max(avatar.width || 0, x + width), fullHeight: Math.max(avatar.height || 0, y + height) };
}

function hideLayers(avatar) {
  const hidden = new Set();
  function release(node) {
    hidden.delete(node);
    const state = hiddenLayers.get(node);
    if (!state || --state.count > 0) return;
    hiddenLayers.delete(node);
    if (!node.destroyed) node.visible = state.visible;
  }
  return {
    refresh() {
      for (const node of hidden) if (node.destroyed) release(node);
      for (const key of portraitLayers) {
        const node = avatar[key];
        if (!node || node.destroyed) continue;
        let state = hiddenLayers.get(node);
        if (!state) hiddenLayers.set(node, state = { count: 0, visible: node.visible });
        if (!hidden.has(node)) { hidden.add(node); state.count++; }
        if (node.visible !== false) state.visible = node.visible;
        node.visible = false;
      }
    },
    dispose() { for (const node of [...hidden]) release(node); },
  };
}

async function fetchBytes(win, url, kind) {
  const href = localTestUrl(url);
  if (!href) throw new Error(`${kind} 只接受 http://127.0.0.1 或 localhost 地址`);
  const response = await win.fetch(href, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${kind} 下载失败（${response.status}）`);
  return response.arrayBuffer();
}

async function decodeImage(win, bytes) {
  const blob = new Blob([bytes]);
  if (typeof win.createImageBitmap === 'function') return win.createImageBitmap(blob);
  const url = win.URL.createObjectURL(blob);
  try {
    const image = new win.Image();
    image.decoding = 'async';
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('图片解码失败'));
      image.src = url;
    });
    return image;
  } finally { win.URL.revokeObjectURL(url); }
}

function createTexture(laya, image) {
  const width = image.naturalWidth ?? image.width, height = image.naturalHeight ?? image.height;
  const bitmap = new laya.Texture2D(width, height);
  try {
    bitmap.loadImageSource(image, true);
    return { texture: new laya.Texture(bitmap), width, height, dispose() { this.texture.destroy?.(); bitmap.destroy?.(); } };
  } catch (error) {
    bitmap.destroy?.();
    throw error;
  }
}

function inspectRuntime(win) {
  const laya = win.Laya, spine = win.spine;
  return {
    laya: !!laya,
    spine: !!spine,
    SpineTemplet: typeof laya?.SpineTemplet,
    SpineSkeleton: typeof laya?.SpineSkeleton,
    SpineVersion: laya?.SpineVersion ?? null,
    SkeletonJson: typeof spine?.SkeletonJson,
    TextureAtlas: typeof spine?.TextureAtlas,
    AtlasAttachmentLoader: typeof spine?.AtlasAttachmentLoader,
    Skeleton: typeof spine?.Skeleton,
    AnimationState: typeof spine?.AnimationState,
    AnimationStateData: typeof spine?.AnimationStateData,
    Texture: typeof spine?.Texture,
    stage: !!laya?.stage,
    Sprite: typeof laya?.Sprite,
  };
}

function wrapSpineTexture(spine, texture, width, height) {
  if (typeof spine.Texture === 'function') {
    try {
      const wrapped = new spine.Texture({ width, height });
      wrapped.setFilters = wrapped.setFilters || function () {};
      wrapped.setWraps = wrapped.setWraps || function () {};
      wrapped.dispose = wrapped.dispose || function () {};
      wrapped.getImage = () => texture;
      return wrapped;
    } catch { /* Fall through to a plain wrapper. */ }
  }
  return {
    width, height, texture,
    setFilters() {}, setWraps() {}, dispose() {},
    getImage() { return texture; },
  };
}

function createSpinePlayer(win, converted, image, animName) {
  const spine = win.spine;
  const runtime = inspectRuntime(win);
  if (!spine?.TextureAtlas || !spine?.AtlasAttachmentLoader || !spine?.SkeletonJson || !spine?.Skeleton
      || !spine?.AnimationState || !spine?.AnimationStateData) {
    throw Object.assign(new Error('当前页面没有可用的 Spine 4.0 运行时'), { runtime });
  }
  const atlas = new spine.TextureAtlas(converted.atlas);
  const page = atlas.pages[0];
  if (!page) throw new Error('atlas 没有贴图页');
  page.setTexture(wrapSpineTexture(spine, image, image.naturalWidth ?? image.width, image.naturalHeight ?? image.height));
  const data = new spine.SkeletonJson(new spine.AtlasAttachmentLoader(atlas)).readSkeletonData(converted.json);
  const skeleton = new spine.Skeleton(data);
  skeleton.setToSetupPose();
  skeleton.updateWorldTransform();
  const state = new spine.AnimationState(new spine.AnimationStateData(data));
  const animations = data.animations.map(item => item.name);
  const play = animName && data.findAnimation(animName) ? animName
    : data.findAnimation('DaiJi') ? 'DaiJi' : animations[0];
  if (!play) throw new Error('转换后的骨骼没有可播放动画');
  state.setAnimation(0, play, true);
  return { atlas, data, skeleton, state, play, animations, runtime };
}

const REGION_TRIANGLES = [0, 1, 2, 2, 3, 0];

function collectMeshes(skeleton) {
  const meshes = [];
  skeleton.updateWorldTransform();
  for (const slot of skeleton.drawOrder) {
    const attachment = slot?.getAttachment?.() ?? slot?.attachment;
    if (!attachment || typeof attachment.computeWorldVertices !== 'function') continue;
    if (attachment.triangles && attachment.uvs && attachment.worldVerticesLength) {
      const vertices = new Float32Array(attachment.worldVerticesLength);
      attachment.computeWorldVertices(slot, 0, vertices.length, vertices, 0, 2);
      meshes.push({ vertices, uvs: attachment.uvs, triangles: attachment.triangles });
      continue;
    }
    if (attachment.uvs?.length === 8 && slot.bone) {
      const vertices = new Float32Array(8);
      attachment.computeWorldVertices(slot.bone, vertices, 0, 2);
      meshes.push({ vertices, uvs: attachment.uvs, triangles: REGION_TRIANGLES });
    }
  }
  return meshes;
}

function fitSkeleton(skeleton, bounds, frame) {
  const width = Math.max(1, bounds.width), height = Math.max(1, bounds.height);
  const scale = Math.min(frame.fullWidth / width, frame.fullHeight / height) * 0.92;
  const cx = bounds.x + width / 2, cy = bounds.y + height / 2;
  skeleton.x = frame.fullWidth / 2 - cx * scale;
  skeleton.y = frame.fullHeight / 2 + cy * scale;
  skeleton.scaleX = scale;
  skeleton.scaleY = -scale;
  skeleton.updateWorldTransform();
  return { scale, cx, cy };
}

function drawMeshes(sprite, texture, meshes, frame) {
  const graphics = sprite.graphics;
  graphics.clear();
  if (!graphics.drawTriangles) return false;
  for (const mesh of meshes) {
    const verts = [];
    for (let i = 0; i < mesh.vertices.length; i += 2) {
      verts.push(mesh.vertices[i] - frame.x, frame.fullHeight - mesh.vertices[i + 1] + frame.y);
    }
    graphics.drawTriangles(texture, 0, 0, verts, Array.from(mesh.uvs), Array.from(mesh.triangles));
  }
  return true;
}

export function createSeatDynamicSkin(win, avatar, converted, image, bgImage, anim) {
  const laya = win.Laya;
  if (!laya?.Sprite || !laya?.Texture2D || !laya?.Texture || !avatar || avatar.destroyed || typeof avatar.addChild !== 'function') {
    throw new Error('当前座位不支持动态皮肤挂载');
  }
  const frame = frameOf(avatar);
  if (!frame) throw new Error('当前座位立绘区域不可用');
  const player = createSpinePlayer(win, converted, image, anim);
  const art = createTexture(laya, image);
  const bg = bgImage ? createTexture(laya, bgImage) : null;
  const layers = hideLayers(avatar);
  const root = new laya.Sprite();
  root.name = mountName;
  root.mouseEnabled = false;
  const bgSprite = bg ? new laya.Sprite() : null;
  const skinSprite = new laya.Sprite();
  skinSprite.mouseEnabled = false;
  if (bgSprite) {
    bgSprite.mouseEnabled = false;
    root.addChild(bgSprite);
  }
  root.addChild(skinSprite);
  let lastBounds = '', lastTime = win.performance?.now?.() ?? Date.now();
  let disposed = false;
  const bounds = setupPoseBounds(converted.skeleton);

  function layout() {
    const next = frameOf(avatar);
    if (!next || root.destroyed) return false;
    const key = [next.x, next.y, next.width, next.height, next.fullWidth, next.fullHeight].join('/');
    root.pos(next.x, next.y);
    root.size(next.width, next.height);
    if (laya.Rectangle) root.scrollRect = new laya.Rectangle(0, 0, next.width, next.height);
    if (bgSprite && bg) {
      const scale = Math.max(next.fullWidth / bg.width, next.fullHeight / bg.height);
      bgSprite.graphics.clear();
      bgSprite.graphics.drawTexture(bg.texture, (next.fullWidth - bg.width * scale) / 2 - next.x, -next.y, bg.width * scale, bg.height * scale);
    }
    fitSkeleton(player.skeleton, bounds, next);
    lastBounds = key;
    return next;
  }

  function tick() {
    if (disposed || root.destroyed || avatar.destroyed) return;
    const now = win.performance?.now?.() ?? Date.now();
    const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;
    const next = frameOf(avatar);
    if (!next) return;
    const key = [next.x, next.y, next.width, next.height, next.fullWidth, next.fullHeight].join('/');
    if (key !== lastBounds) layout();
    player.state.update(dt);
    player.state.apply(player.skeleton);
    fitSkeleton(player.skeleton, bounds, next);
    const meshes = collectMeshes(player.skeleton);
    if (!drawMeshes(skinSprite, art.texture, meshes, next)) {
      skinSprite.graphics.clear();
    }
  }

  try {
    if (!layout()) throw new Error('当前座位立绘区域不可用');
    if (typeof avatar.addChildAt === 'function') avatar.addChildAt(root, 0);
    else avatar.addChild(root);
    layers.refresh();
    tick();
  } catch (error) {
    layers.dispose();
    root.destroy?.(true);
    art.dispose();
    bg?.dispose();
    throw error;
  }

  const raf = win.requestAnimationFrame?.bind(win);
  let handle = 0;
  const loop = () => {
    if (disposed) return;
    tick();
    handle = raf ? raf(loop) : win.setTimeout(loop, 16);
  };
  handle = raf ? raf(loop) : win.setTimeout(loop, 16);

  return {
    player,
    refresh() {
      if (disposed || root.destroyed || avatar.destroyed) return;
      if (root.parent !== avatar) {
        if (typeof avatar.addChildAt === 'function') avatar.addChildAt(root, 0);
        else avatar.addChild(root);
      }
      layers.refresh();
      tick();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (raf) win.cancelAnimationFrame?.(handle);
      else win.clearTimeout(handle);
      layers.dispose();
      if (!root.destroyed) root.destroy?.(true);
      art.dispose();
      bg?.dispose();
    },
  };
}

function selfAvatar(runtime) {
  const ui = runtime.scene()?.SelfSeatUi;
  const seat = runtime.game?.SelfSeat;
  if (!ui || !seat || runtime.game.IsViewerOrReplay?.() !== false) return null;
  return ui.SeatAvatar ?? ui.seatAvatar ?? null;
}

export function installDynamicSkinTest(runtime) {
  const win = runtime.window;
  let mounted = null;
  let last = status(false, 'idle', '', { runtime: inspectRuntime(win) });

  function clear() {
    mounted?.dispose();
    mounted = null;
    last = status(true, 'cleared', '', { runtime: inspectRuntime(win) });
    return last;
  }

  async function mount(options = {}) {
    const info = { runtime: inspectRuntime(win) };
    try {
      clear();
      last = status(false, 'fetch', '', info);
      const [skel, atlasBuf, png, bg] = await Promise.all([
        fetchBytes(win, options.skelUrl, 'skel'),
        fetchBytes(win, options.atlasUrl, 'atlas'),
        fetchBytes(win, options.pngUrl, 'png'),
        options.bgUrl ? fetchBytes(win, options.bgUrl, 'bg') : Promise.resolve(null),
      ]);
      const atlas = new TextDecoder('utf-8').decode(atlasBuf);
      last = status(false, 'convert', '', info);
      const converted = convertSpine36Skin({ skel, atlas, pngName: options.pngUrl.split('/').pop() });
      info.stats = converted.stats;
      info.rename = converted.rename;
      info.animations = Object.keys(converted.json.animations);
      const image = await decodeImage(win, png);
      const bgImage = bg ? await decodeImage(win, bg) : null;
      const avatar = selfAvatar(runtime);
      if (!avatar) throw new Error('进入牌局并选将后可挂载动态皮肤');
      last = status(false, 'mount', '', info);
      mounted = createSeatDynamicSkin(win, avatar, converted, image, bgImage, options.anim);
      info.play = mounted.player.play;
      info.runtimeAnimations = mounted.player.animations;
      last = status(true, 'mounted', '', info);
      win.console.info('[工具箱重制版] 动态皮肤已挂载', last);
      return last;
    } catch (error) {
      last = status(false, last.stage === 'mounted' ? 'mount' : last.stage, error, { ...info, runtime: inspectRuntime(win) });
      win.console.error('[工具箱重制版] 动态皮肤挂载失败', last);
      return last;
    }
  }

  win.__sgsolTestDynamicSkin = options => mount(options);
  win.__sgsolClearDynamicSkin = () => clear();
  runtime.cleanup(() => {
    clear();
    if (win.__sgsolTestDynamicSkin === mount) delete win.__sgsolTestDynamicSkin;
    if (win.__sgsolClearDynamicSkin) delete win.__sgsolClearDynamicSkin;
  });

  return {
    refresh() {
      if (!mounted) return;
      if (!selfAvatar(runtime)) { clear(); return; }
      mounted.refresh();
    },
    snapshot: () => last,
  };
}
