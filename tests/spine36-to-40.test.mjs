import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  convertSpine36Skin, convertSpine36To40, inspectSpine40Json, normalizeAnimationNames,
  normalizeSpineAtlas, parseSpine36Binary, parseSpineAtlas,
} from '../userscript/spine36-to-40.mjs';
import { installDynamicSkinTest } from '../userscript/dynamic-skin.mjs';

class BinaryWriter {
  constructor() { this.bytes = []; }
  byte(value) { this.bytes.push(value & 0xff); }
  boolean(value) { this.byte(value ? 1 : 0); }
  short(value) { this.byte(value >> 8); this.byte(value); }
  int32(value) { this.byte(value >> 24); this.byte(value >> 16); this.byte(value >> 8); this.byte(value); }
  float(value) {
    const buffer = new ArrayBuffer(4);
    new DataView(buffer).setFloat32(0, value, false);
    this.bytes.push(...new Uint8Array(buffer));
  }
  varint(value, optimizePositive = true) {
    let n = optimizePositive ? value >>> 0 : ((value << 1) ^ (value >> 31)) >>> 0;
    while (n > 0x7f) { this.byte((n & 0x7f) | 0x80); n >>>= 7; }
    this.byte(n);
  }
  string(value) {
    if (value == null) { this.varint(0); return; }
    if (value === '') { this.varint(1); return; }
    const encoded = new TextEncoder().encode(value);
    this.varint(encoded.length + 1);
    this.bytes.push(...encoded);
  }
  toUint8Array() { return Uint8Array.from(this.bytes); }
}

function writeFixture({ animation = 'play', curve = [0.25, 0, 0.75, 1] } = {}) {
  const out = new BinaryWriter();
  out.string('fixture-hash');
  out.string('3.6.38');
  out.float(64);
  out.float(96);
  out.boolean(false);
  out.varint(1);
  out.string('root');
  out.float(0); out.float(0); out.float(0);
  out.float(1); out.float(1); out.float(0); out.float(0); out.float(0);
  out.varint(0);
  out.varint(1);
  out.string('hero');
  out.varint(0);
  out.int32(-1);
  out.int32(-1);
  out.string('hero');
  out.varint(0);
  out.varint(0);
  out.varint(0);
  out.varint(0);
  out.varint(1);
  out.varint(0);
  out.varint(1);
  out.string('hero');
  out.string(null);
  out.byte(0);
  out.string(null);
  out.float(0); out.float(0); out.float(0);
  out.float(1); out.float(1); out.float(32); out.float(48);
  out.int32(-1);
  out.varint(0);
  out.varint(0);
  out.varint(1);
  out.string(animation);
  out.varint(0);
  out.varint(1);
  out.varint(0);
  out.varint(1);
  out.byte(0);
  out.varint(2);
  out.float(0); out.float(0);
  out.byte(2);
  for (const value of curve) out.float(value);
  out.float(1); out.float(30);
  out.varint(0);
  out.varint(0);
  out.varint(0);
  out.varint(0);
  out.varint(0);
  out.varint(0);
  return out.toUint8Array();
}

const atlasText = `
hero.png
size: 32,48
format: RGBA8888
filter: Linear,Linear
repeat: none
hero
  rotate: false
  xy: 0, 0
  size: 32, 48
  orig: 32, 48
  offset: 0, 0
  index: -1
`;

test('合成 Spine 3.6 二进制可解析并导出 4.0 JSON', () => {
  const skeleton = parseSpine36Binary(writeFixture());
  assert.equal(skeleton.version, '3.6.38');
  assert.equal(skeleton.bones.length, 1);
  assert.equal(skeleton.slots[0].attachment, 'hero');
  assert.equal(skeleton.skins[0].attachments[0].entries[0].attachment.width, 32);
  const { json, rename } = convertSpine36To40(skeleton);
  inspectSpine40Json(json);
  assert.equal(json.skeleton.spine, '4.0.64');
  assert.equal(json.skins[0].name, 'default');
  assert.ok(json.skins[0].attachments.hero.hero);
  assert.equal(rename.play, 'DaiJi');
  assert.ok(json.animations.DaiJi);
  assert.ok(json.animations.play);
  const rotate = json.animations.DaiJi.bones.root.rotate;
  assert.equal(rotate[0].value, 0);
  assert.equal(rotate[1].value, 30);
  assert.deepEqual(rotate[0].curve, [0.25, 0, 0.75, 30]);
});

test('动画名会补齐重制版需要的 DaiJi/GongJi/JiNeng/ChuChang', () => {
  const named = normalizeAnimationNames({
    play: { bones: {} },
    gongji: { bones: {} },
    jineng: { bones: {} },
    chuchang: { bones: {} },
  });
  assert.deepEqual(Object.keys(named.animations).sort(), ['ChuChang', 'DaiJi', 'GongJi', 'JiNeng', 'chuchang', 'gongji', 'jineng', 'play']);
  assert.equal(named.animations.DaiJi, named.animations.play);
});

test('3.6 atlas 可规范化为 4.0 TextureAtlas 仍能读取的文本', () => {
  const parsed = parseSpineAtlas(atlasText);
  assert.equal(parsed.pages[0].name, 'hero.png');
  assert.equal(parsed.regionCount, 1);
  const normalized = normalizeSpineAtlas(atlasText, 'daiji2.png');
  assert.match(normalized.text, /daiji2\.png/);
  assert.match(normalized.text, /rotate: false/);
  assert.match(normalized.text, /index: -1/);
});

test('拒绝非 3.6 版本和截断文件', () => {
  const bytes = writeFixture();
  assert.throws(() => parseSpine36Binary(bytes.subarray(0, 12)), /截断|3\.6/);
  const broken = writeFixture();
  const writer = new BinaryWriter();
  writer.string('hash');
  writer.string('4.0.64');
  writer.float(1); writer.float(1); writer.boolean(false);
  assert.throws(() => parseSpine36Binary(writer.toUint8Array()), /不是 Spine 3.6/);
  void broken;
});

test('动态皮肤测试入口拒绝非本机地址，并返回结构化状态', async () => {
  const win = {
    console: { info() {}, error() {} },
    Laya: {},
    fetch: async () => { throw new Error('不应请求外部地址'); },
  };
  const runtime = { window: win, scene: () => null, game: {}, cleanup() {} };
  installDynamicSkinTest(runtime);
  const denied = await win.__sgsolTestDynamicSkin({
    skelUrl: 'https://example.com/a.skel',
    atlasUrl: 'http://127.0.0.1/a.atlas',
    pngUrl: 'http://127.0.0.1/a.png',
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.stage, 'fetch');
  assert.match(denied.error, /127\.0\.0\.1|localhost/);
  const cleared = win.__sgsolClearDynamicSkin();
  assert.equal(cleared.ok, true);
  assert.equal(cleared.stage, 'cleared');
});

const sampleRoot = '/cursor/stores/bot/yjcm-spine36-samples';
test('真实 Spine 3.6.38 样例可完整转换', { skip: !existsSync(sampleRoot) }, () => {
  const results = [];
  for (const id of readdirSync(sampleRoot)) {
    for (const file of readdirSync(join(sampleRoot, id)).filter(name => name.endsWith('.skel'))) {
      const stem = file.replace(/\.skel$/, '');
      const converted = convertSpine36Skin({
        skel: readFileSync(join(sampleRoot, id, file)),
        atlas: readFileSync(join(sampleRoot, id, stem + '.atlas'), 'utf8'),
        pngName: stem + '.png',
      });
      const info = inspectSpine40Json(converted.json);
      assert.equal(converted.stats.version, '3.6.38');
      assert.ok(converted.stats.bones > 0 && converted.stats.slots > 0 && converted.stats.meshes > 0);
      assert.equal(info.hasDaiJi, true);
      assert.ok(converted.atlasInfo.regionCount > 0);
      results.push({ id, stem, bones: converted.stats.bones, slots: converted.stats.slots, meshes: converted.stats.meshes });
    }
  }
  assert.equal(results.length, 5);
});
