import assert from 'node:assert/strict';
import test from 'node:test';
import { allowedCrossUrl, mobileListUrl, yjcmAssetUrl } from '../userscript/cross-fetch.mjs';
import { buildYjcmStaticIndex, compactYjcmIndex, restoreYjcmIndex, searchYjcmSkins } from '../userscript/cross-yjcm.mjs';
import { readMobileRows, searchMobileSkins } from '../userscript/cross-mobile.mjs';
import { canPaintPortrait, createSeatPortrait } from '../userscript/cross-portrait.mjs';

test('外服资源地址只允许一将成名静态图和移动版图库', () => {
  assert.equal(yjcmAssetUrl(0, '100101'), 'https://web.sanguosha.com/x/pc/res/assets/runtime/general/seat/static/100101.png');
  assert.equal(mobileListUrl(2, 1), 'https://share.sanguosha.cn/api/skins/list?page=1&type=2&limit=100');
  assert.equal(allowedCrossUrl('https://web.sanguosha.com/x/pc/res/assets/runtime/general/seat/static/100101.png')?.kind, 'image');
  assert.equal(allowedCrossUrl('https://share.sanguosha.cn/api/skins/list?page=1&type=1&limit=100')?.kind, 'json');
  assert.equal(allowedCrossUrl('https://sjwx-oss.sanguosha.cn/skins/image/skins6ae99cd35125520261103.jpg')?.kind, 'image');
  assert.equal(allowedCrossUrl('https://waym.sanguosha.cn/update/cloud.php'), null);
  assert.equal(allowedCrossUrl('https://evil.example/skins/image/a.jpg'), null);
  assert.equal(allowedCrossUrl('https://web.sanguosha.com/x/pc/res/config/Config.sgs'), null);
});

test('一将成名静态索引按武将检索，并丢弃没有素材的条目', () => {
  const index = buildYjcmStaticIndex({
    version: 'abc:def',
    versions: { 'res/assets/runtime/general/seat/static/100101.png': 1 },
    resources: { resources: [] },
    textures: {},
    GameGeneralConfig: { GeneralConf: [
      { GeneralID: 1, GeneralName: '刘备' },
      { GeneralID: 60, GeneralName: '刘备', NamePrefix: ['界'] },
    ] },
    GeneralSkinInfoConfig: { SkinConf: [
      { SkinID: 100101, ItemName: '经典形象*刘备', RelationGeneralID: [1, 60], Resource: 100101 },
      { SkinID: 9, ItemName: '体验皮肤*刘备', RelationGeneralID: [1], Resource: 9 },
      { SkinID: 8, ItemName: '无图*刘备', RelationGeneralID: [1], Resource: 'missing' },
    ] },
  });
  assert.equal(index.entries.length, 2);
  assert.deepEqual([...new Set(searchYjcmSkins(index, '', { general: '界刘备' }).map(entry => entry.id))], [100101]);
  assert.equal(searchYjcmSkins(index, '经典')[0].name, '经典形象');
  const restored = restoreYjcmIndex(compactYjcmIndex(index));
  assert.equal(restored.entries.length, 2);
  assert.equal(searchYjcmSkins(restored, '刘备').length, 2);
});

test('移动版目录只收录允许的图库图片', () => {
  const index = readMobileRows([[
    { id: 179, name: '神锋靖世', general: '曹纯', inner_banner: 'https://sjwx-oss.sanguosha.cn/skins/image/skins6ae99cd35125520261103.jpg',
      banner_img_thumb: 'https://sjwx-oss.sanguosha.cn/skins/image/skins6ae99cd36590e20261103.jpg' },
    { id: 1, name: '坏图', general: '刘备', inner_banner: 'https://evil.example/a.jpg' },
  ]]);
  assert.equal(index.entries.length, 1);
  assert.equal(searchMobileSkins(index, '曹纯')[0].id, 179);
  assert.equal(searchMobileSkins(index, '', { general: '界曹纯' }).length, 1);
});

test('座位立绘覆盖会隐藏原生图层，释放后恢复可见性', () => {
  class Texture2D {
    constructor(width, height) { this.width = width; this.height = height; }
    loadImageSource() {}
    destroy() { this.destroyed = true; }
  }
  class Texture {
    constructor(bitmap) { this.bitmap = bitmap; this.width = bitmap.width; this.height = bitmap.height; }
    destroy() { this.destroyed = true; }
  }
  class Sprite {
    constructor() { this.children = []; this.graphics = { clear() {}, drawTexture() {} }; this.width = 0; this.height = 0; }
    pos(x, y) { this.x = x; this.y = y; }
    size(width, height) { this.width = width; this.height = height; }
    addChildAt(child) { this.children.unshift(child); child.parent = this; }
    destroy() { this.destroyed = true; }
  }
  class Rectangle {
    constructor(x, y, width, height) { Object.assign(this, { x, y, width, height }); }
  }
  const skinTex = { visible: true };
  const avatar = Object.assign(new Sprite(), {
    width: 146, height: 225, skinTex, addChild(child) { this.children.push(child); child.parent = this; },
  });
  const laya = { Texture2D, Texture, Sprite, Rectangle };
  assert.equal(canPaintPortrait(laya, avatar), true);
  const portrait = createSeatPortrait(laya, avatar, { naturalWidth: 200, naturalHeight: 300 });
  assert.equal(skinTex.visible, false);
  assert.equal(avatar.children[0].name, 'sgs-remake-cross-portrait');
  portrait.refresh();
  portrait.dispose();
  assert.equal(skinTex.visible, true);
  assert.equal(avatar.children[0].destroyed, true);
});
