const portraitLayers = ['skinTex', 'skinBigSps', 'spineSkeleon', 'skeleton', 'skeletonBg', 'skeletonTop', 'tempStaticSkin'];
const portraitName = 'sgs-remake-cross-portrait';
const hiddenLayers = new WeakMap();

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

function createTexture(laya, image) {
  const width = image.naturalWidth ?? image.width, height = image.naturalHeight ?? image.height;
  const bitmap = new laya.Texture2D(width, height);
  try {
    bitmap.loadImageSource(image, true);
    return { texture: new laya.Texture(bitmap), dispose() { this.texture.destroy?.(); bitmap.destroy?.(); } };
  } catch (error) {
    bitmap.destroy?.();
    throw error;
  }
}

export function canPaintPortrait(laya, avatar) {
  return Boolean(laya?.Texture2D && laya?.Texture && laya?.Sprite && avatar && !avatar.destroyed
    && typeof avatar.addChild === 'function' && frameOf(avatar));
}

export function createSeatPortrait(laya, avatar, image) {
  if (!canPaintPortrait(laya, avatar)) throw new Error('当前座位不支持外服立绘');
  const art = createTexture(laya, image);
  const layers = hideLayers(avatar);
  const sprite = new laya.Sprite();
  sprite.name = portraitName;
  sprite.mouseEnabled = false;
  let lastBounds = '';
  function draw() {
    const frame = frameOf(avatar);
    if (!frame || sprite.destroyed) return false;
    const key = [frame.x, frame.y, frame.width, frame.height, frame.fullWidth, frame.fullHeight].join('/');
    if (lastBounds === key) return true;
    const scale = Math.max(frame.fullWidth / art.texture.width, frame.fullHeight / art.texture.height);
    const imageWidth = art.texture.width * scale, imageHeight = art.texture.height * scale;
    sprite.pos(frame.x, frame.y);
    sprite.size(frame.width, frame.height);
    sprite.graphics.clear();
    sprite.graphics.drawTexture(art.texture, (frame.fullWidth - imageWidth) / 2 - frame.x, -frame.y, imageWidth, imageHeight);
    if (laya.Rectangle) sprite.scrollRect = new laya.Rectangle(0, 0, frame.width, frame.height);
    lastBounds = key;
    return true;
  }
  try {
    if (!draw()) throw new Error('当前座位立绘区域不可用');
    if (typeof avatar.addChildAt === 'function') avatar.addChildAt(sprite, 0);
    else avatar.addChild(sprite);
    layers.refresh();
  } catch (error) {
    layers.dispose();
    sprite.destroy?.(true);
    art.dispose();
    throw error;
  }
  return {
    refresh() {
      if (sprite.destroyed || avatar.destroyed) return;
      if (sprite.parent !== avatar) {
        if (typeof avatar.addChildAt === 'function') avatar.addChildAt(sprite, 0);
        else avatar.addChild(sprite);
      }
      sprite.visible = draw();
      if (sprite.visible) layers.refresh();
    },
    dispose() {
      layers.dispose();
      if (!sprite.destroyed) sprite.destroy?.(true);
      art.dispose();
    },
  };
}
