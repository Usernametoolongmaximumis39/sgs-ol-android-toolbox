// Spine 3.6 binary skeleton → Spine 4.0 JSON. Format follows the public 3.6
// binary layout (hash/version strings, big-endian floats, unsigned varints).

const BONE_ROTATE = 0, BONE_TRANSLATE = 1, BONE_SCALE = 2, BONE_SHEAR = 3;
const SLOT_ATTACHMENT = 0, SLOT_COLOR = 1, SLOT_TWO_COLOR = 2;
const PATH_POSITION = 0, PATH_SPACING = 1, PATH_MIX = 2;
const CURVE_STEPPED = 1, CURVE_BEZIER = 2;
const ATTACH_REGION = 0, ATTACH_BOUNDING_BOX = 1, ATTACH_MESH = 2, ATTACH_LINKED_MESH = 3;
const ATTACH_PATH = 4, ATTACH_POINT = 5, ATTACH_CLIPPING = 6;
const TRANSFORM_MODES = ['normal', 'onlyTranslation', 'noRotationOrReflection', 'noScale', 'noScaleOrReflection'];
const BLEND_MODES = ['normal', 'additive', 'multiply', 'screen'];
const POSITION_MODES = ['fixed', 'percent'];
const SPACING_MODES = ['length', 'fixed', 'percent'];
const ROTATE_MODES = ['tangent', 'chain', 'chainScale'];
const ANIM_ALIASES = [
  ['DaiJi', ['daiji', 'daiji2', 'play', 'idle', 'stand']],
  ['GongJi', ['gongji', 'gongji2', 'attack']],
  ['JiNeng', ['jineng', 'jineng2', 'skill']],
  ['ChuChang', ['chuchang', 'chuchang2', 'ruchang']],
];

class BinaryReader {
  constructor(bytes) {
    this.bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    this.offset = 0;
  }
  remaining() { return this.bytes.byteLength - this.offset; }
  require(n) {
    if (this.offset + n > this.bytes.byteLength) throw new Error(`Spine 3.6 二进制在偏移 ${this.offset} 处截断`);
  }
  readByte() {
    this.require(1);
    return this.bytes[this.offset++];
  }
  readSByte() {
    const value = this.readByte();
    return value > 127 ? value - 256 : value;
  }
  readBoolean() { return this.readByte() !== 0; }
  readShort() {
    this.require(2);
    const value = this.view.getInt16(this.offset, false);
    this.offset += 2;
    return value;
  }
  readInt32() {
    this.require(4);
    const value = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return value;
  }
  readFloat() {
    this.require(4);
    const value = this.view.getFloat32(this.offset, false);
    this.offset += 4;
    return value;
  }
  readVarint(optimizePositive) {
    let b = this.readByte();
    let result = b & 0x7f;
    if (b & 0x80) {
      b = this.readByte();
      result |= (b & 0x7f) << 7;
      if (b & 0x80) {
        b = this.readByte();
        result |= (b & 0x7f) << 14;
        if (b & 0x80) {
          b = this.readByte();
          result |= (b & 0x7f) << 21;
          if (b & 0x80) {
            b = this.readByte();
            result |= (b & 0x7f) << 28;
          }
        }
      }
    }
    return optimizePositive ? result >>> 0 : ((result >>> 1) ^ -(result & 1));
  }
  readString() {
    const byteCount = this.readVarint(true);
    if (byteCount === 0) return null;
    if (byteCount === 1) return '';
    const length = byteCount - 1;
    this.require(length);
    const slice = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return decodeUtf8(slice);
  }
  readFloatArray(n, scale = 1) {
    const array = new Array(n);
    for (let i = 0; i < n; i++) array[i] = this.readFloat() * scale;
    return array;
  }
  readShortArray() {
    const n = this.readVarint(true);
    const array = new Array(n);
    for (let i = 0; i < n; i++) array[i] = this.readShort();
    return array;
  }
}

function decodeUtf8(bytes) {
  if (typeof TextDecoder === 'function') return new TextDecoder('utf-8').decode(bytes);
  let out = '', i = 0;
  while (i < bytes.length) {
    const b = bytes[i++];
    if (b < 0x80) out += String.fromCharCode(b);
    else if (b < 0xe0) out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i++] & 0x3f));
    else if (b < 0xf0) out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f));
    else {
      const cp = ((b & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f);
      const u = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (u >> 10), 0xdc00 + (u & 0x3ff));
    }
  }
  return out;
}

function rgba8888(value) {
  const n = value >>> 0;
  return [
    ((n >>> 24) & 0xff) / 255,
    ((n >>> 16) & 0xff) / 255,
    ((n >>> 8) & 0xff) / 255,
    (n & 0xff) / 255,
  ];
}

function rgb888(value) {
  const n = value >>> 0;
  return [((n >>> 16) & 0xff) / 255, ((n >>> 8) & 0xff) / 255, (n & 0xff) / 255];
}

function hexColor(channels) {
  return channels.map(channel => Math.round(Math.min(1, Math.max(0, channel)) * 255).toString(16).padStart(2, '0')).join('');
}

function readVertices(input, vertexCount, scale) {
  if (!input.readBoolean()) {
    return { weighted: false, vertices: input.readFloatArray(vertexCount << 1, scale), bones: null };
  }
  const bones = [], vertices = [];
  for (let i = 0; i < vertexCount; i++) {
    const boneCount = input.readVarint(true);
    bones.push(boneCount);
    for (let ii = 0; ii < boneCount; ii++) {
      bones.push(input.readVarint(true));
      vertices.push(input.readFloat() * scale, input.readFloat() * scale, input.readFloat());
    }
  }
  return { weighted: true, vertices, bones };
}

function jsonVertices(mesh) {
  if (!mesh.weighted) return mesh.vertices.slice();
  const vertices = [];
  for (let i = 0, w = 0, n = mesh.bones.length; i < n;) {
    const boneCount = mesh.bones[i++];
    vertices.push(boneCount);
    for (let ii = 0; ii < boneCount; ii++) {
      vertices.push(mesh.bones[i++], mesh.vertices[w++], mesh.vertices[w++], mesh.vertices[w++]);
    }
  }
  return vertices;
}

function readAttachment(input, skeleton, slotIndex, attachmentName, nonessential, scale) {
  let name = input.readString();
  if (name == null) name = attachmentName;
  const type = input.readByte();
  if (type === ATTACH_REGION) {
    let path = input.readString();
    const rotation = input.readFloat();
    const x = input.readFloat() * scale, y = input.readFloat() * scale;
    const scaleX = input.readFloat(), scaleY = input.readFloat();
    const width = input.readFloat() * scale, height = input.readFloat() * scale;
    const color = rgba8888(input.readInt32());
    if (path == null) path = name;
    return { type: 'region', name, path, rotation, x, y, scaleX, scaleY, width, height, color };
  }
  if (type === ATTACH_BOUNDING_BOX) {
    const vertexCount = input.readVarint(true);
    const mesh = readVertices(input, vertexCount, scale);
    const color = nonessential ? rgba8888(input.readInt32()) : null;
    return { type: 'boundingbox', name, vertexCount, ...mesh, color };
  }
  if (type === ATTACH_MESH) {
    let path = input.readString();
    const color = rgba8888(input.readInt32());
    const vertexCount = input.readVarint(true);
    const uvs = input.readFloatArray(vertexCount << 1, 1);
    const triangles = input.readShortArray();
    const mesh = readVertices(input, vertexCount, scale);
    const hull = input.readVarint(true);
    let edges = null, width = 0, height = 0;
    if (nonessential) {
      edges = input.readShortArray();
      width = input.readFloat() * scale;
      height = input.readFloat() * scale;
    }
    if (path == null) path = name;
    return { type: 'mesh', name, path, color, vertexCount, uvs, triangles, hull, edges, width, height, ...mesh };
  }
  if (type === ATTACH_LINKED_MESH) {
    let path = input.readString();
    const color = rgba8888(input.readInt32());
    const skinName = input.readString();
    const parent = input.readString();
    const inheritDeform = input.readBoolean();
    let width = 0, height = 0;
    if (nonessential) {
      width = input.readFloat() * scale;
      height = input.readFloat() * scale;
    }
    if (path == null) path = name;
    return { type: 'linkedmesh', name, path, color, skin: skinName, parent, deform: inheritDeform, width, height, slotIndex };
  }
  if (type === ATTACH_PATH) {
    const closed = input.readBoolean();
    const constantSpeed = input.readBoolean();
    const vertexCount = input.readVarint(true);
    const mesh = readVertices(input, vertexCount, scale);
    const lengths = input.readFloatArray(vertexCount / 3, scale);
    const color = nonessential ? rgba8888(input.readInt32()) : null;
    return { type: 'path', name, closed, constantSpeed, vertexCount, lengths, color, ...mesh };
  }
  if (type === ATTACH_POINT) {
    const rotation = input.readFloat();
    const x = input.readFloat() * scale, y = input.readFloat() * scale;
    const color = nonessential ? rgba8888(input.readInt32()) : null;
    return { type: 'point', name, rotation, x, y, color };
  }
  if (type === ATTACH_CLIPPING) {
    const endSlot = input.readVarint(true);
    const vertexCount = input.readVarint(true);
    const mesh = readVertices(input, vertexCount, scale);
    const color = nonessential ? rgba8888(input.readInt32()) : null;
    return { type: 'clipping', name, endSlot, vertexCount, color, ...mesh };
  }
  throw new Error(`未知的 Spine 3.6 附件类型 ${type}（${attachmentName}）`);
}

function readSkin(input, skeleton, skinName, nonessential, scale) {
  const slotCount = input.readVarint(true);
  if (slotCount === 0) return null;
  const attachments = [];
  for (let i = 0; i < slotCount; i++) {
    const slotIndex = input.readVarint(true);
    const entries = [];
    for (let ii = 0, nn = input.readVarint(true); ii < nn; ii++) {
      const name = input.readString();
      entries.push({ name, attachment: readAttachment(input, skeleton, slotIndex, name, nonessential, scale) });
    }
    attachments.push({ slotIndex, entries });
  }
  return { name: skinName, attachments };
}

function readCurve(input, frame) {
  const type = input.readByte();
  if (type === CURVE_STEPPED) frame.curve = 'stepped';
  else if (type === CURVE_BEZIER) frame.curve = [input.readFloat(), input.readFloat(), input.readFloat(), input.readFloat()];
}

function findSkinAttachment(skeleton, skinIndex, slotIndex, attachmentName) {
  const skin = skeleton.skins[skinIndex];
  if (!skin) throw new Error(`皮肤索引 ${skinIndex} 不存在`);
  const slot = skin.attachments.find(entry => entry.slotIndex === slotIndex);
  const found = slot?.entries.find(entry => entry.name === attachmentName)?.attachment;
  if (!found) throw new Error(`变形附件不存在: ${skin.name}/${slotIndex}/${attachmentName}`);
  return found;
}

function readAnimation(input, name, skeleton, scale) {
  const animation = { name, slots: {}, bones: {}, ik: {}, transform: {}, path: {}, deform: {}, drawOrder: [], events: [] };

  for (let i = 0, n = input.readVarint(true); i < n; i++) {
    const slotIndex = input.readVarint(true);
    const slotName = skeleton.slots[slotIndex]?.name;
    if (!slotName) throw new Error(`动画 ${name} 引用了无效插槽 ${slotIndex}`);
    const slotMap = animation.slots[slotName] ?? (animation.slots[slotName] = {});
    for (let ii = 0, nn = input.readVarint(true); ii < nn; ii++) {
      const timelineType = input.readByte();
      const frameCount = input.readVarint(true);
      if (timelineType === SLOT_ATTACHMENT) {
        const frames = [];
        for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
          frames.push({ time: input.readFloat(), name: input.readString() });
        }
        slotMap.attachment = frames;
      } else if (timelineType === SLOT_COLOR) {
        const frames = [];
        for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
          const frame = { time: input.readFloat(), color: rgba8888(input.readInt32()) };
          if (frameIndex < frameCount - 1) readCurve(input, frame);
          frames.push(frame);
        }
        slotMap.color = frames;
      } else if (timelineType === SLOT_TWO_COLOR) {
        const frames = [];
        for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
          const frame = { time: input.readFloat(), light: rgba8888(input.readInt32()), dark: rgb888(input.readInt32()) };
          if (frameIndex < frameCount - 1) readCurve(input, frame);
          frames.push(frame);
        }
        slotMap.twoColor = frames;
      } else throw new Error(`未知插槽时间轴 ${timelineType}`);
    }
  }

  for (let i = 0, n = input.readVarint(true); i < n; i++) {
    const boneIndex = input.readVarint(true);
    const boneName = skeleton.bones[boneIndex]?.name;
    if (!boneName) throw new Error(`动画 ${name} 引用了无效骨骼 ${boneIndex}`);
    const boneMap = animation.bones[boneName] ?? (animation.bones[boneName] = {});
    for (let ii = 0, nn = input.readVarint(true); ii < nn; ii++) {
      const timelineType = input.readByte();
      const frameCount = input.readVarint(true);
      if (timelineType === BONE_ROTATE) {
        const frames = [];
        for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
          const frame = { time: input.readFloat(), angle: input.readFloat() };
          if (frameIndex < frameCount - 1) readCurve(input, frame);
          frames.push(frame);
        }
        boneMap.rotate = frames;
      } else if (timelineType === BONE_TRANSLATE || timelineType === BONE_SCALE || timelineType === BONE_SHEAR) {
        const frames = [];
        const timelineScale = timelineType === BONE_TRANSLATE ? scale : 1;
        for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
          const frame = { time: input.readFloat(), x: input.readFloat() * timelineScale, y: input.readFloat() * timelineScale };
          if (frameIndex < frameCount - 1) readCurve(input, frame);
          frames.push(frame);
        }
        boneMap[timelineType === BONE_SCALE ? 'scale' : timelineType === BONE_SHEAR ? 'shear' : 'translate'] = frames;
      } else throw new Error(`未知骨骼时间轴 ${timelineType}`);
    }
  }

  for (let i = 0, n = input.readVarint(true); i < n; i++) {
    const index = input.readVarint(true);
    const constraint = skeleton.ik[index];
    if (!constraint) throw new Error(`动画 ${name} 引用了无效 IK ${index}`);
    const frameCount = input.readVarint(true);
    const frames = [];
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
      const frame = { time: input.readFloat(), mix: input.readFloat(), bendPositive: input.readSByte() >= 0 };
      if (frameIndex < frameCount - 1) readCurve(input, frame);
      frames.push(frame);
    }
    animation.ik[constraint.name] = frames;
  }

  for (let i = 0, n = input.readVarint(true); i < n; i++) {
    const index = input.readVarint(true);
    const constraint = skeleton.transform[index];
    if (!constraint) throw new Error(`动画 ${name} 引用了无效变换约束 ${index}`);
    const frameCount = input.readVarint(true);
    const frames = [];
    for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
      const frame = {
        time: input.readFloat(),
        rotateMix: input.readFloat(),
        translateMix: input.readFloat(),
        scaleMix: input.readFloat(),
        shearMix: input.readFloat(),
      };
      if (frameIndex < frameCount - 1) readCurve(input, frame);
      frames.push(frame);
    }
    animation.transform[constraint.name] = frames;
  }

  for (let i = 0, n = input.readVarint(true); i < n; i++) {
    const index = input.readVarint(true);
    const constraint = skeleton.path[index];
    if (!constraint) throw new Error(`动画 ${name} 引用了无效路径约束 ${index}`);
    const pathMap = animation.path[constraint.name] ?? (animation.path[constraint.name] = {});
    for (let ii = 0, nn = input.readVarint(true); ii < nn; ii++) {
      const timelineType = input.readByte();
      const frameCount = input.readVarint(true);
      if (timelineType === PATH_POSITION || timelineType === PATH_SPACING) {
        const frames = [];
        const keyed = timelineType === PATH_SPACING ? 'spacing' : 'position';
        const timelineScale = timelineType === PATH_SPACING
          ? (constraint.spacingMode === 'length' || constraint.spacingMode === 'fixed' ? scale : 1)
          : (constraint.positionMode === 'fixed' ? scale : 1);
        for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
          const frame = { time: input.readFloat(), [keyed]: input.readFloat() * timelineScale };
          if (frameIndex < frameCount - 1) readCurve(input, frame);
          frames.push(frame);
        }
        pathMap[keyed] = frames;
      } else if (timelineType === PATH_MIX) {
        const frames = [];
        for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
          const frame = { time: input.readFloat(), rotateMix: input.readFloat(), translateMix: input.readFloat() };
          if (frameIndex < frameCount - 1) readCurve(input, frame);
          frames.push(frame);
        }
        pathMap.mix = frames;
      } else throw new Error(`未知路径时间轴 ${timelineType}`);
    }
  }

  for (let i = 0, n = input.readVarint(true); i < n; i++) {
    const skinIndex = input.readVarint(true);
    const skin = skeleton.skins[skinIndex];
    if (!skin) throw new Error(`动画 ${name} 引用了无效皮肤 ${skinIndex}`);
    const skinMap = animation.deform[skin.name] ?? (animation.deform[skin.name] = {});
    for (let ii = 0, nn = input.readVarint(true); ii < nn; ii++) {
      const slotIndex = input.readVarint(true);
      const slotName = skeleton.slots[slotIndex]?.name;
      if (!slotName) throw new Error(`变形时间轴引用了无效插槽 ${slotIndex}`);
      const slotMap = skinMap[slotName] ?? (skinMap[slotName] = {});
      for (let iii = 0, nnn = input.readVarint(true); iii < nnn; iii++) {
        const attachmentName = input.readString();
        const attachment = findSkinAttachment(skeleton, skinIndex, slotIndex, attachmentName);
        const weighted = !!attachment.bones;
        const deformLength = weighted ? attachment.vertices.length / 3 * 2 : (attachment.vertices?.length ?? 0);
        const frameCount = input.readVarint(true);
        const frames = [];
        for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
          const time = input.readFloat();
          let end = input.readVarint(true);
          const frame = { time };
          if (end !== 0) {
            const start = input.readVarint(true);
            end += start;
            const vertices = [];
            for (let v = start; v < end; v++) vertices.push(input.readFloat() * scale);
            if (start) frame.offset = start;
            frame.vertices = vertices;
          }
          if (frameIndex < frameCount - 1) readCurve(input, frame);
          frames.push(frame);
          void deformLength;
        }
        slotMap[attachmentName] = frames;
      }
    }
  }

  const drawOrderCount = input.readVarint(true);
  for (let i = 0; i < drawOrderCount; i++) {
    const time = input.readFloat();
    const offsetCount = input.readVarint(true);
    const offsets = [];
    for (let ii = 0; ii < offsetCount; ii++) {
      const slotIndex = input.readVarint(true);
      // Spine 3.6 stores draw-order offsets as varints that Java reads as signed ints.
      offsets.push({ slot: skeleton.slots[slotIndex]?.name, offset: input.readVarint(true) | 0 });
    }
    animation.drawOrder.push({ time, offsets });
  }

  const eventCount = input.readVarint(true);
  for (let i = 0; i < eventCount; i++) {
    const time = input.readFloat();
    const eventData = skeleton.events[input.readVarint(true)];
    if (!eventData) throw new Error(`动画 ${name} 引用了无效事件`);
    const event = {
      time, name: eventData.name,
      intValue: input.readVarint(false),
      floatValue: input.readFloat(),
    };
    event.stringValue = input.readBoolean() ? input.readString() : eventData.stringValue;
    animation.events.push(event);
  }

  return animation;
}

export function parseSpine36Binary(bytes, { scale = 1 } = {}) {
  const input = new BinaryReader(bytes);
  const skeleton = {
    hash: input.readString(),
    version: input.readString(),
    width: input.readFloat(),
    height: input.readFloat(),
    nonessential: input.readBoolean(),
    fps: 30,
    imagesPath: null,
    bones: [],
    slots: [],
    ik: [],
    transform: [],
    path: [],
    skins: [],
    events: [],
    animations: [],
  };
  if (skeleton.hash === '') skeleton.hash = null;
  if (skeleton.version === '') skeleton.version = null;
  if (skeleton.version && !String(skeleton.version).startsWith('3.6')) {
    throw new Error(`不是 Spine 3.6 骨骼，版本为 ${skeleton.version}`);
  }
  if (skeleton.nonessential) {
    skeleton.fps = input.readFloat();
    skeleton.imagesPath = input.readString();
    if (skeleton.imagesPath === '') skeleton.imagesPath = null;
  }

  for (let i = 0, n = input.readVarint(true); i < n; i++) {
    const name = input.readString();
    const parentIndex = i === 0 ? -1 : input.readVarint(true);
    const bone = {
      name,
      parent: parentIndex >= 0 ? skeleton.bones[parentIndex]?.name : null,
      rotation: input.readFloat(),
      x: input.readFloat() * scale,
      y: input.readFloat() * scale,
      scaleX: input.readFloat(),
      scaleY: input.readFloat(),
      shearX: input.readFloat(),
      shearY: input.readFloat(),
      length: input.readFloat() * scale,
      transform: TRANSFORM_MODES[input.readVarint(true)] ?? 'normal',
      color: skeleton.nonessential ? rgba8888(input.readInt32()) : null,
    };
    skeleton.bones.push(bone);
  }

  for (let i = 0, n = input.readVarint(true); i < n; i++) {
    const name = input.readString();
    const bone = skeleton.bones[input.readVarint(true)];
    if (!bone) throw new Error(`插槽 ${name} 引用了无效骨骼`);
    const color = rgba8888(input.readInt32());
    const darkValue = input.readInt32();
    const slot = {
      name,
      bone: bone.name,
      color,
      dark: darkValue === -1 ? null : rgb888(darkValue),
      attachment: input.readString(),
      blend: BLEND_MODES[input.readVarint(true)] ?? 'normal',
    };
    skeleton.slots.push(slot);
  }

  for (let i = 0, n = input.readVarint(true); i < n; i++) {
    const constraint = { name: input.readString(), order: input.readVarint(true), bones: [] };
    for (let ii = 0, nn = input.readVarint(true); ii < nn; ii++) {
      constraint.bones.push(skeleton.bones[input.readVarint(true)]?.name);
    }
    constraint.target = skeleton.bones[input.readVarint(true)]?.name;
    constraint.mix = input.readFloat();
    constraint.bendPositive = input.readSByte() >= 0;
    skeleton.ik.push(constraint);
  }

  for (let i = 0, n = input.readVarint(true); i < n; i++) {
    const constraint = { name: input.readString(), order: input.readVarint(true), bones: [] };
    for (let ii = 0, nn = input.readVarint(true); ii < nn; ii++) {
      constraint.bones.push(skeleton.bones[input.readVarint(true)]?.name);
    }
    constraint.target = skeleton.bones[input.readVarint(true)]?.name;
    constraint.local = input.readBoolean();
    constraint.relative = input.readBoolean();
    constraint.rotation = input.readFloat();
    constraint.x = input.readFloat() * scale;
    constraint.y = input.readFloat() * scale;
    constraint.scaleX = input.readFloat();
    constraint.scaleY = input.readFloat();
    constraint.shearY = input.readFloat();
    constraint.rotateMix = input.readFloat();
    constraint.translateMix = input.readFloat();
    constraint.scaleMix = input.readFloat();
    constraint.shearMix = input.readFloat();
    skeleton.transform.push(constraint);
  }

  for (let i = 0, n = input.readVarint(true); i < n; i++) {
    const constraint = { name: input.readString(), order: input.readVarint(true), bones: [] };
    for (let ii = 0, nn = input.readVarint(true); ii < nn; ii++) {
      constraint.bones.push(skeleton.bones[input.readVarint(true)]?.name);
    }
    constraint.target = skeleton.slots[input.readVarint(true)]?.name;
    constraint.positionMode = POSITION_MODES[input.readVarint(true)] ?? 'percent';
    constraint.spacingMode = SPACING_MODES[input.readVarint(true)] ?? 'length';
    constraint.rotateMode = ROTATE_MODES[input.readVarint(true)] ?? 'tangent';
    constraint.rotation = input.readFloat();
    constraint.position = input.readFloat();
    if (constraint.positionMode === 'fixed') constraint.position *= scale;
    constraint.spacing = input.readFloat();
    if (constraint.spacingMode === 'length' || constraint.spacingMode === 'fixed') constraint.spacing *= scale;
    constraint.rotateMix = input.readFloat();
    constraint.translateMix = input.readFloat();
    skeleton.path.push(constraint);
  }

  const defaultSkin = readSkin(input, skeleton, 'default', skeleton.nonessential, scale);
  if (defaultSkin) skeleton.skins.push(defaultSkin);
  for (let i = 0, n = input.readVarint(true); i < n; i++) {
    const skin = readSkin(input, skeleton, input.readString(), skeleton.nonessential, scale);
    if (skin) skeleton.skins.push(skin);
  }

  for (let i = 0, n = input.readVarint(true); i < n; i++) {
    skeleton.events.push({
      name: input.readString(),
      intValue: input.readVarint(false),
      floatValue: input.readFloat(),
      stringValue: input.readString(),
    });
  }

  for (let i = 0, n = input.readVarint(true); i < n; i++) {
    skeleton.animations.push(readAnimation(input, input.readString(), skeleton, scale));
  }

  if (input.remaining() !== 0) {
    throw new Error(`Spine 3.6 二进制解析后仍剩余 ${input.remaining()} 字节`);
  }
  return skeleton;
}

function curveAbs(curve, time1, time2, pairs) {
  if (!curve) return undefined;
  if (curve === 'stepped') return 'stepped';
  const [cx1, cy1, cx2, cy2] = curve;
  const out = [];
  for (const [value1, value2] of pairs) {
    out.push(
      time1 + (time2 - time1) * cx1,
      value1 + (value2 - value1) * cy1,
      time1 + (time2 - time1) * cx2,
      value1 + (value2 - value1) * cy2,
    );
  }
  return out;
}

function emitFrames(frames, valuePairs) {
  return frames.map((frame, index) => {
    const next = frames[index + 1];
    const out = { ...frame };
    delete out.curve;
    if (frame.curve && next) out.curve = curveAbs(frame.curve, frame.time, next.time, valuePairs(frame, next));
    return out;
  });
}

function cleanObject(map) {
  return Object.keys(map).length ? map : undefined;
}

function emitAttachment(attachment, slots) {
  if (attachment.type === 'region') {
    const out = { width: attachment.width, height: attachment.height };
    if (attachment.path !== attachment.name) out.path = attachment.path;
    if (attachment.x) out.x = attachment.x;
    if (attachment.y) out.y = attachment.y;
    if (attachment.scaleX !== 1) out.scaleX = attachment.scaleX;
    if (attachment.scaleY !== 1) out.scaleY = attachment.scaleY;
    if (attachment.rotation) out.rotation = attachment.rotation;
    if (hexColor(attachment.color) !== 'ffffffff') out.color = hexColor(attachment.color);
    return out;
  }
  if (attachment.type === 'boundingbox') {
    const out = { type: 'boundingbox', vertexCount: attachment.vertexCount, vertices: jsonVertices(attachment) };
    if (attachment.color && hexColor(attachment.color) !== 'ffffffff') out.color = hexColor(attachment.color);
    return out;
  }
  if (attachment.type === 'mesh') {
    const out = {
      type: 'mesh',
      uvs: attachment.uvs,
      triangles: attachment.triangles,
      vertices: jsonVertices(attachment),
      hull: attachment.hull,
    };
    if (attachment.path !== attachment.name) out.path = attachment.path;
    if (hexColor(attachment.color) !== 'ffffffff') out.color = hexColor(attachment.color);
    if (attachment.edges) out.edges = attachment.edges;
    if (attachment.width) out.width = attachment.width;
    if (attachment.height) out.height = attachment.height;
    return out;
  }
  if (attachment.type === 'linkedmesh') {
    const out = { type: 'linkedmesh', parent: attachment.parent, deform: attachment.deform !== false };
    if (attachment.path !== attachment.name) out.path = attachment.path;
    if (attachment.skin) out.skin = attachment.skin;
    if (hexColor(attachment.color) !== 'ffffffff') out.color = hexColor(attachment.color);
    if (attachment.width) out.width = attachment.width;
    if (attachment.height) out.height = attachment.height;
    return out;
  }
  if (attachment.type === 'path') {
    const out = {
      type: 'path',
      vertexCount: attachment.vertexCount,
      vertices: jsonVertices(attachment),
      lengths: attachment.lengths,
    };
    if (attachment.closed) out.closed = true;
    if (attachment.constantSpeed === false) out.constantSpeed = false;
    if (attachment.color && hexColor(attachment.color) !== 'ff6500ff') out.color = hexColor(attachment.color);
    return out;
  }
  if (attachment.type === 'point') {
    const out = { type: 'point' };
    if (attachment.x) out.x = attachment.x;
    if (attachment.y) out.y = attachment.y;
    if (attachment.rotation) out.rotation = attachment.rotation;
    if (attachment.color && hexColor(attachment.color) !== 'f1f100ff') out.color = hexColor(attachment.color);
    return out;
  }
  if (attachment.type === 'clipping') {
    const out = {
      type: 'clipping',
      end: slots[attachment.endSlot]?.name,
      vertexCount: attachment.vertexCount,
      vertices: jsonVertices(attachment),
    };
    if (attachment.color && hexColor(attachment.color) !== 'ce3a3aff') out.color = hexColor(attachment.color);
    return out;
  }
  throw new Error(`无法导出附件类型 ${attachment.type}`);
}

function emitAnimation(animation) {
  const out = {};
  const slots = {};
  for (const [slotName, slotMap] of Object.entries(animation.slots)) {
    const dest = {};
    if (slotMap.attachment) dest.attachment = slotMap.attachment.map(frame => ({ time: frame.time, name: frame.name }));
    if (slotMap.color) {
      dest.rgba = emitFrames(slotMap.color, (frame, next) => frame.color.map((value, i) => [value, next.color[i]]))
        .map(frame => ({ time: frame.time, color: hexColor(frame.color), ...(frame.curve ? { curve: frame.curve } : {}) }));
    }
    if (slotMap.twoColor) {
      dest.rgba2 = emitFrames(slotMap.twoColor, (frame, next) => [
        ...frame.light.map((value, i) => [value, next.light[i]]),
        ...frame.dark.map((value, i) => [value, next.dark[i]]),
      ]).map(frame => ({
        time: frame.time,
        light: hexColor(frame.light),
        dark: hexColor(frame.dark),
        ...(frame.curve ? { curve: frame.curve } : {}),
      }));
    }
    slots[slotName] = dest;
  }
  if (Object.keys(slots).length) out.slots = slots;

  const bones = {};
  for (const [boneName, boneMap] of Object.entries(animation.bones)) {
    const dest = {};
    if (boneMap.rotate) {
      dest.rotate = emitFrames(boneMap.rotate, (frame, next) => [[frame.angle, next.angle]])
        .map(frame => ({ time: frame.time, value: frame.angle, ...(frame.curve ? { curve: frame.curve } : {}) }));
    }
    for (const key of ['translate', 'scale', 'shear']) {
      if (!boneMap[key]) continue;
      dest[key] = emitFrames(boneMap[key], (frame, next) => [[frame.x, next.x], [frame.y, next.y]])
        .map(frame => ({ time: frame.time, x: frame.x, y: frame.y, ...(frame.curve ? { curve: frame.curve } : {}) }));
    }
    bones[boneName] = dest;
  }
  if (Object.keys(bones).length) out.bones = bones;

  if (Object.keys(animation.ik).length) {
    out.ik = {};
    for (const [name, frames] of Object.entries(animation.ik)) {
      out.ik[name] = emitFrames(frames, (frame, next) => [[frame.mix, next.mix]]).map(frame => ({
        time: frame.time, mix: frame.mix, bendPositive: frame.bendPositive, ...(frame.curve ? { curve: frame.curve } : {}),
      }));
    }
  }
  if (Object.keys(animation.transform).length) {
    out.transform = {};
    for (const [name, frames] of Object.entries(animation.transform)) {
      out.transform[name] = emitFrames(frames, (frame, next) => [
        [frame.rotateMix, next.rotateMix], [frame.translateMix, next.translateMix],
        [frame.translateMix, next.translateMix], [frame.scaleMix, next.scaleMix],
        [frame.scaleMix, next.scaleMix], [frame.shearMix, next.shearMix],
      ]).map(frame => ({
        time: frame.time, mixRotate: frame.rotateMix, mixX: frame.translateMix, mixY: frame.translateMix,
        mixScaleX: frame.scaleMix, mixScaleY: frame.scaleMix, mixShearY: frame.shearMix,
        ...(frame.curve ? { curve: frame.curve } : {}),
      }));
    }
  }
  if (Object.keys(animation.path).length) {
    out.path = {};
    for (const [name, pathMap] of Object.entries(animation.path)) {
      const dest = {};
      if (pathMap.position) {
        dest.position = emitFrames(pathMap.position, (frame, next) => [[frame.position, next.position]])
          .map(frame => ({ time: frame.time, value: frame.position, ...(frame.curve ? { curve: frame.curve } : {}) }));
      }
      if (pathMap.spacing) {
        dest.spacing = emitFrames(pathMap.spacing, (frame, next) => [[frame.spacing, next.spacing]])
          .map(frame => ({ time: frame.time, value: frame.spacing, ...(frame.curve ? { curve: frame.curve } : {}) }));
      }
      if (pathMap.mix) {
        dest.mix = emitFrames(pathMap.mix, (frame, next) => [
          [frame.rotateMix, next.rotateMix], [frame.translateMix, next.translateMix], [frame.translateMix, next.translateMix],
        ]).map(frame => ({
          time: frame.time, mixRotate: frame.rotateMix, mixX: frame.translateMix, mixY: frame.translateMix,
          ...(frame.curve ? { curve: frame.curve } : {}),
        }));
      }
      out.path[name] = dest;
    }
  }
  if (Object.keys(animation.deform).length) {
    out.deform = {};
    for (const [skinName, skinMap] of Object.entries(animation.deform)) {
      out.deform[skinName] = {};
      for (const [slotName, slotMap] of Object.entries(skinMap)) {
        out.deform[skinName][slotName] = {};
        for (const [attachmentName, frames] of Object.entries(slotMap)) {
          out.deform[skinName][slotName][attachmentName] = emitFrames(frames, () => [[0, 1]]).map(frame => {
            const dest = { time: frame.time };
            if (frame.offset) dest.offset = frame.offset;
            if (frame.vertices) dest.vertices = frame.vertices;
            if (frame.curve) dest.curve = frame.curve;
            return dest;
          });
        }
      }
    }
  }
  if (animation.drawOrder.length) {
    out.drawOrder = animation.drawOrder.map(frame => {
      const dest = { time: frame.time };
      if (frame.offsets.length) dest.offsets = frame.offsets;
      return dest;
    });
  }
  if (animation.events.length) {
    out.events = animation.events.map(event => {
      const dest = { time: event.time, name: event.name };
      if (event.intValue) dest.int = event.intValue;
      if (event.floatValue) dest.float = event.floatValue;
      if (event.stringValue) dest.string = event.stringValue;
      return dest;
    });
  }
  return out;
}

export function normalizeAnimationNames(animations) {
  const names = Object.keys(animations);
  const lower = new Map(names.map(name => [name.toLowerCase(), name]));
  const next = { ...animations };
  const rename = {};
  const aliasTo = (target, sources) => {
    if (next[target]) return;
    const source = sources.map(alias => lower.get(alias)).find(Boolean);
    if (!source) return;
    next[target] = animations[source];
    rename[source] = target;
  };
  aliasTo('DaiJi', ['daiji', 'daiji2', 'play', 'idle', 'stand']);
  if (!next.DaiJi && names[0]) {
    next.DaiJi = animations[names[0]];
    rename[names[0]] = 'DaiJi';
  }
  for (const [target, aliases] of ANIM_ALIASES) {
    if (target !== 'DaiJi') aliasTo(target, aliases);
  }
  return { animations: next, rename };
}

export function convertSpine36To40(skeleton, { renameAnimations = true } = {}) {
  const json = {
    skeleton: {
      hash: skeleton.hash,
      spine: '4.0.64',
      width: skeleton.width,
      height: skeleton.height,
      fps: skeleton.fps,
      images: skeleton.imagesPath ?? undefined,
    },
    bones: skeleton.bones.map(bone => {
      const out = { name: bone.name };
      if (bone.parent) out.parent = bone.parent;
      if (bone.length) out.length = bone.length;
      if (bone.rotation) out.rotation = bone.rotation;
      if (bone.x) out.x = bone.x;
      if (bone.y) out.y = bone.y;
      if (bone.scaleX !== 1) out.scaleX = bone.scaleX;
      if (bone.scaleY !== 1) out.scaleY = bone.scaleY;
      if (bone.shearX) out.shearX = bone.shearX;
      if (bone.shearY) out.shearY = bone.shearY;
      if (bone.transform && bone.transform !== 'normal') out.transform = bone.transform;
      if (bone.color && hexColor(bone.color) !== '9b9b9bff') out.color = hexColor(bone.color);
      return out;
    }),
    slots: skeleton.slots.map(slot => {
      const out = { name: slot.name, bone: slot.bone };
      if (hexColor(slot.color) !== 'ffffffff') out.color = hexColor(slot.color);
      if (slot.dark) out.dark = hexColor(slot.dark);
      if (slot.attachment) out.attachment = slot.attachment;
      if (slot.blend && slot.blend !== 'normal') out.blend = slot.blend;
      return out;
    }),
  };
  if (skeleton.ik.length) {
    json.ik = skeleton.ik.map(constraint => ({
      name: constraint.name,
      order: constraint.order,
      bones: constraint.bones,
      target: constraint.target,
      mix: constraint.mix,
      bendPositive: constraint.bendPositive,
    }));
  }
  if (skeleton.transform.length) {
    json.transform = skeleton.transform.map(constraint => ({
      name: constraint.name,
      order: constraint.order,
      bones: constraint.bones,
      target: constraint.target,
      rotation: constraint.rotation,
      x: constraint.x,
      y: constraint.y,
      scaleX: constraint.scaleX,
      scaleY: constraint.scaleY,
      shearY: constraint.shearY,
      mixRotate: constraint.rotateMix,
      mixX: constraint.translateMix,
      mixY: constraint.translateMix,
      mixScaleX: constraint.scaleMix,
      mixScaleY: constraint.scaleMix,
      mixShearY: constraint.shearMix,
      local: constraint.local,
      relative: constraint.relative,
    }));
  }
  if (skeleton.path.length) {
    json.path = skeleton.path.map(constraint => ({
      name: constraint.name,
      order: constraint.order,
      bones: constraint.bones,
      target: constraint.target,
      positionMode: constraint.positionMode,
      spacingMode: constraint.spacingMode,
      rotateMode: constraint.rotateMode,
      rotation: constraint.rotation,
      position: constraint.position,
      spacing: constraint.spacing,
      mixRotate: constraint.rotateMix,
      mixX: constraint.translateMix,
      mixY: constraint.translateMix,
    }));
  }
  json.skins = skeleton.skins.map(skin => {
    const attachments = {};
    for (const slot of skin.attachments) {
      const slotName = skeleton.slots[slot.slotIndex]?.name;
      if (!slotName) throw new Error(`皮肤 ${skin.name} 引用了无效插槽 ${slot.slotIndex}`);
      attachments[slotName] = {};
      for (const entry of slot.entries) attachments[slotName][entry.name] = emitAttachment(entry.attachment, skeleton.slots);
    }
    return { name: skin.name, attachments };
  });
  if (skeleton.events.length) {
    json.events = {};
    for (const event of skeleton.events) {
      const out = {};
      if (event.intValue) out.int = event.intValue;
      if (event.floatValue) out.float = event.floatValue;
      if (event.stringValue) out.string = event.stringValue;
      json.events[event.name] = out;
    }
  }
  const animations = {};
  for (const animation of skeleton.animations) animations[animation.name] = emitAnimation(animation);
  const named = renameAnimations ? normalizeAnimationNames(animations) : { animations, rename: {} };
  json.animations = named.animations;
  json.skeleton.convertedFrom = skeleton.version;
  return { json, rename: named.rename };
}

export function parseSpineAtlas(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const pages = [];
  let page = null, region = null;
  const readEntry = line => {
    const trimmed = line.trim();
    const colon = trimmed.indexOf(':');
    if (colon < 0) return null;
    return [trimmed.slice(0, colon).trim(), trimmed.slice(colon + 1).split(',').map(part => part.trim())];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { page = null; region = null; continue; }
    if (!page) {
      page = { name: line.trim(), fields: {}, regions: [] };
      pages.push(page);
      region = null;
      continue;
    }
    const entry = readEntry(line);
    if (!region && entry) { page.fields[entry[0]] = entry[1]; continue; }
    if (!entry) {
      region = { name: line.trim(), fields: {} };
      page.regions.push(region);
      continue;
    }
    if (region) region.fields[entry[0]] = entry[1];
  }
  return { pages, regionCount: pages.reduce((sum, item) => sum + item.regions.length, 0) };
}

export function normalizeSpineAtlas(text, pngName) {
  const atlas = parseSpineAtlas(text);
  if (!atlas.pages.length) throw new Error('atlas 没有贴图页');
  const lines = [];
  for (const page of atlas.pages) {
    const name = pngName && atlas.pages.length === 1 ? pngName : page.name;
    lines.push('', name);
    const size = page.fields.size;
    if (size) lines.push(`size: ${size.join(',')}`);
    lines.push(`format: ${(page.fields.format ?? ['RGBA8888']).join(',')}`);
    lines.push(`filter: ${(page.fields.filter ?? ['Linear', 'Linear']).join(',')}`);
    lines.push(`repeat: ${(page.fields.repeat ?? ['none']).join(',')}`);
    if (page.fields.pma) lines.push(`pma: ${page.fields.pma.join(',')}`);
    for (const region of page.regions) {
      lines.push(region.name);
      const rotate = region.fields.rotate?.[0] ?? 'false';
      lines.push(`  rotate: ${rotate}`);
      if (region.fields.xy) lines.push(`  xy: ${region.fields.xy.join(', ')}`);
      if (region.fields.size) lines.push(`  size: ${region.fields.size.join(', ')}`);
      if (region.fields.orig) lines.push(`  orig: ${region.fields.orig.join(', ')}`);
      if (region.fields.offset) lines.push(`  offset: ${region.fields.offset.join(', ')}`);
      lines.push(`  index: ${region.fields.index?.[0] ?? '-1'}`);
    }
  }
  lines.push('');
  return { text: lines.join('\n'), atlas };
}

export function convertSpine36Skin({ skel, atlas, pngName } = {}) {
  const skeleton = parseSpine36Binary(skel);
  const converted = convertSpine36To40(skeleton);
  const atlasOut = atlas != null ? normalizeSpineAtlas(atlas, pngName) : null;
  const attachments = skeleton.skins.reduce((sum, skin) => sum + skin.attachments.reduce((n, slot) => n + slot.entries.length, 0), 0);
  const meshes = skeleton.skins.reduce((sum, skin) => sum + skin.attachments.reduce((n, slot) =>
    n + slot.entries.filter(entry => entry.attachment.type === 'mesh' || entry.attachment.type === 'linkedmesh').length, 0), 0);
  return {
    skeleton,
    json: converted.json,
    atlas: atlasOut?.text ?? null,
    atlasInfo: atlasOut?.atlas ?? null,
    rename: converted.rename,
    stats: {
      version: skeleton.version,
      bones: skeleton.bones.length,
      slots: skeleton.slots.length,
      skins: skeleton.skins.length,
      attachments,
      meshes,
      ik: skeleton.ik.length,
      transform: skeleton.transform.length,
      path: skeleton.path.length,
      events: skeleton.events.length,
      animations: skeleton.animations.map(animation => animation.name),
      width: skeleton.width,
      height: skeleton.height,
    },
  };
}

export function inspectSpine40Json(json) {
  if (!json?.skeleton || !Array.isArray(json.bones) || !Array.isArray(json.slots) || !Array.isArray(json.skins)) {
    throw new Error('Spine 4.0 JSON 结构不完整');
  }
  if (!json.animations || typeof json.animations !== 'object') throw new Error('Spine 4.0 JSON 缺少动画');
  return {
    bones: json.bones.length,
    slots: json.slots.length,
    skins: json.skins.length,
    animations: Object.keys(json.animations),
    hasDaiJi: !!json.animations.DaiJi,
  };
}

export function setupPoseBounds(skeleton) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const bones = new Map();
  for (const bone of skeleton.bones) {
    const parent = bone.parent ? bones.get(bone.parent) : { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    const rad = ((parent.rotation ?? 0) + 0) * Math.PI / 180;
    const x = (parent.x ?? 0) + bone.x * Math.cos(rad) * (parent.scaleX ?? 1) - bone.y * Math.sin(rad) * (parent.scaleY ?? 1);
    const y = (parent.y ?? 0) + bone.x * Math.sin(rad) * (parent.scaleX ?? 1) + bone.y * Math.cos(rad) * (parent.scaleY ?? 1);
    bones.set(bone.name, { x, y, rotation: (parent.rotation ?? 0) + bone.rotation, scaleX: (parent.scaleX ?? 1) * bone.scaleX, scaleY: (parent.scaleY ?? 1) * bone.scaleY });
  }
  const defaultSkin = skeleton.skins.find(skin => skin.name === 'default') ?? skeleton.skins[0];
  if (defaultSkin) {
    for (const slot of defaultSkin.attachments) {
      const slotData = skeleton.slots[slot.slotIndex];
      const bone = bones.get(slotData?.bone) ?? { x: 0, y: 0 };
      for (const entry of slot.entries) {
        const attachment = entry.attachment;
        if (attachment.type === 'region') {
          const hw = attachment.width * Math.abs(attachment.scaleX) / 2;
          const hh = attachment.height * Math.abs(attachment.scaleY) / 2;
          minX = Math.min(minX, bone.x + attachment.x - hw);
          maxX = Math.max(maxX, bone.x + attachment.x + hw);
          minY = Math.min(minY, bone.y + attachment.y - hh);
          maxY = Math.max(maxY, bone.y + attachment.y + hh);
        }
      }
    }
  }
  if (![minX, minY, maxX, maxY].every(Number.isFinite)) {
    return { x: 0, y: 0, width: skeleton.width || 1, height: skeleton.height || 1 };
  }
  return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}
