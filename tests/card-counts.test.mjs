import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { skillCount } from '../shared/plugins/cards/skill-counts.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const { outputFiles: [bundle] } = await build({
  absWorkingDir: root, alias: { '@toolbox/src': './shared' },
  stdin: { resolveDir: root, contents: `
    export { createRuntime, createSettings } from './userscript/runtime.mjs';
    export { installCards } from './userscript/cards.mjs';` },
  platform: 'node', format: 'esm', bundle: true, write: false,
});
const { createRuntime, createSettings, installCards } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.contents).toString('base64'));

test('界钟会排异从一次起计，读取不到次数时保留未知，普通钟会不额外标记', () => {
  const seen = new Set();
  const skill = { Seat: { InDealRound: true }, SkillId: 3915, SpecialModeDesc: '出牌阶段限一次，本阶段此技能改为限两次。' };
  for (const [limit, used, expected] of [[1, 0, 1], [1, 1, 0], [2, 1, 1], [2, 2, 0], [1, 0, 1],
    [undefined, 0, null], [1, undefined, null]]) {
    skill.TimelimitRound = limit;
    skill.GetSkillUseCountInRound = () => used;
    assert.equal(skillCount(skill, seen).remaining, expected);
  }
  assert.equal(skillCount({ ...skill, SkillId: 440, SpecialModeDesc: '出牌阶段限一次，你可以移去一张“权”。' }), null);
  skill.Seat.InDealRound = false;
  assert.equal(skillCount(skill, seen), null);
});

// Mount the remake entry point without a DOM. Feed only public proxy events.
function table(t) {
  const listeners = new Map(), labels = new Set(), updates = [];
  const proxy = {
    on: (type, owner, callback) => listeners.set(type, callback),
    off: type => listeners.delete(type),
  };
  const seat = { Index: 0, IsSelf: true, InDealRound: true, shaInfo: { NoLimit: true } };
  const skill = { ID: 3915, Seat: seat, TimelimitRound: 1, GetSkillUseCountInRound: () => 0 };
  const parent = { addChild(node) { labels.add(node); node.parent = this; } };
  const self = { Seat: seat, skillItems: [{ Skill: skill, parent, x: 10, y: 10, width: 70 }] };
  const scene = { SceneName: 'RogueLikeGameScene', SelfSeatUi: self };
  class Text {
    size(width) { this.width = width; }
    scale() {}
    pos() {}
    destroy() { this.destroyed = true; labels.delete(this); }
  }
  const window = {
    Laya: { stage: { _children: [scene] }, Text, Event: {}, ClassUtils: { _classMap: {
      DailySignWindow: { prototype: { loginMgr: { proxy } } },
      NormalCard: { GetInstance: id => ({ CardName: id === 7 ? '火杀' : '牌', FirstSkillId: id === 6 ? 1 : 0 }) },
    } } },
    console, localStorage: { getItem: () => null, setItem() {} },
    setInterval() {}, clearInterval() {}, queueMicrotask: update => updates.push(update),
  };
  const settings = createSettings(window), runtime = createRuntime(window, settings);
  const { getRemainingSlash } = installCards(runtime);
  const flush = () => { while (updates.length) updates.shift()(); };
  const send = (type, data = {}) => {
    listeners.get(type)({ Protocol: { Data: { ProtoObj: data } } });
    flush();
  };
  const phase = (phase, curSeatId = 0) => send('GsCGamephaseNtf', { curSeatId, phase });
  const slash = () => send('MsgNtfUseCardType', { castSeatId: 0, spellId: 1, useType: 1 });
  t.after(() => {
    assert.deepEqual(runtime.dispose(), []);
    assert.equal(listeners.size, 0);
    assert.equal(labels.size, 0);
    assert.equal(getRemainingSlash(), null);
  });
  send('MsgGamePlayCardNtf', { data: [6, 7, 8] });
  return { seat, self, skill, labels, send, phase, slash, left: getRemainingSlash, settings, flush };
}

test('安卓 Seat 和技能 ID 能挂载次数，出牌阶段结束隐藏，停用释放', t => {
  const { seat, skill, labels, phase, settings, flush } = table(t);
  const [label] = labels;
  assert.equal(label.text, '1');
  skill.GetSkillUseCountInRound = () => 1;
  phase(4);
  assert.equal(label.text, '0');
  skill.TimelimitRound = 2;
  phase(4);
  assert.equal(label.text, '1');
  seat.InDealRound = false;
  phase(5);
  assert.equal(label.visible, false);
  settings.set('skillCounts', false);
  flush();
  assert.equal(labels.size, 0);
});

test('稳定进攻按整回合实际出杀计数，战法图标晚到、禁用和额外出牌阶段均不误计', t => {
  const { seat, self, send, phase, slash, left } = table(t);
  phase(0);
  phase(4);
  send('PubGsCUseCard', { seatId: 0, spellId: 0, cardId: 6, UseType: 1 });
  assert.equal(left(), Infinity);
  self.zhanFaItems = [{ PlotID: 2209 }];
  assert.equal(left(), 5);
  send('PubGsCUseCard', { SeatID: 1, SpellID: 1, useType: 1 });
  send('PubGsCUseCard', { SeatID: 0, SpellID: 1, useType: 2 });
  send('PubGsCUseCard', { SeatID: 0, SpellID: 8, CardID: 6 });
  send('MsgNtfUseCardType', { CastSeatID: 0, SpellID: 1, is_send: true });
  send('PubGsCUseSpell', { SeatID: 0, SpellID: 1, DestSeatIDs: [1, 2] });
  assert.equal(left(), 5);
  send('MsgNtfUseCardType', { cast_seat_id: 0, spell_id: 11111 });
  phase(5); phase(4);
  assert.equal(left(), 4);
  send('PubGsCUseCard', { SeatID: 0, SpellID: 11112, CardIDs: [6, 8] });
  send('PubGsCUseCard', { SeatID: 0, CardIDs: [7] });
  send('MsgNtfUseCardType', { CastSeatID: 0, SpellID: 11114 });
  assert.equal(left(), 1);
  slash(); slash();
  assert.equal(left(), 0);
  phase(0); slash(); phase(0);
  assert.equal(left(), 5);
  seat.shaInfo.Disabled = true;
  assert.equal(left(), 0);
  seat.shaInfo.Disabled = false;
  phase(0, 1); slash();
  assert.equal(left(), 6);
  seat.IsDead = true;
  assert.equal(left(), null);
});

test('重连和缺包时稳定进攻保留未知，换回合才恢复，离桌清空', t => {
  const { seat, send, phase, slash, left } = table(t);
  seat.HasSkill = id => id === 13197;
  for (const [type, data] of [['MsgReconnectGame'], ['MsgReconnectGameHand'], ['PubGsCMoveCard', { data: Array(2049).fill(7) }],
    ['MsgGamePlayCardNtf', { data: [6, 7], is_resume: true }], ['MsgGameTurnNtf', { curSeatId: 0, is_resume: true, turn: 2 }]]) {
    phase(0); phase(4); slash();
    assert.equal(left(), 5);
    send(type, data);
    phase(4); slash();
    assert.equal(left(), null, type);
  }
  send('MsgGameTurnNtf', { curSeatId: 0, turn: 3 });
  assert.equal(left(), 6);
  send('ClientLeavetableRep');
  assert.equal(left(), null);
});

test('普通出杀上限尚未包含加成时才计入额外次数', t => {
  const { seat, left } = table(t);
  seat.shaInfo.NoLimit = false;
  seat.GetStateValue = key => key === 321 ? 2 : 0;
  const Targets = [1, 1];
  seat.GetSeatState = () => ({ Targets });
  assert.equal(left(), 2);
  Targets[1] = 3;
  assert.equal(left(), 2);
  Targets[1] = 1;
  seat.InDealRound = false;
  assert.equal(left(), 0);
});
