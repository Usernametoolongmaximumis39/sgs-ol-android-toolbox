import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ResourceScope } from '../shared/core/resources.js';
import { createPeixiuDisplay } from '../shared/plugins/play-assist/peixiu/index.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const { outputFiles: [bundle] } = await build({
  absWorkingDir: root, alias: { '@toolbox/src': './shared' },
  stdin: { contents: `
    export { createSettings } from './userscript/runtime.mjs';
    export { createXushaoAssist } from './userscript/hero-assist/xushao.mjs';
    export { createHandSort } from './userscript/cards/sort.mjs';`, resolveDir: root },
  platform: 'node', format: 'esm', bundle: true, write: false,
});
const { createSettings, createXushaoAssist, createHandSort } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.contents).toString('base64'));

test('裴秀在无网页环境识别 Seat，锦囊目标变化时同步走法和高亮，不影响原生选人', t => {
  const scope = new ResourceScope();
  t.after(() => scope.dispose());
  const layer = { name: 'BackgroundLayer', getChildByName: () => map };
  const map = { parent: layer, boardLayer: {}, mapState: { mapId: 1, currentPos: 1, drawnCells: [],
    mapConfig: { Cells: [1, 2], RewardCells: [{ CellID: 2 }], SpecialCells: [] } } };
  const window = { Laya: { stage: { _children: [layer] } } };
  const self = { IsSelf: true, InDealRound: true, HasSkill: id => id === 4021 };
  const other = { UnSelectReason: 7 };
  const skill = { TargetCountMin: 2, get TargetSelector() { return this.targetSelector; } };
  const live = skill.targetSelector = { targets: [other], IsAllowSeat(seat) {
    seat.UnSelectReason = 9;
    return this.skill.TargetSelector.targets.length ? seat === self && other.reachesSelf : seat === other;
  } };
  const card = { CardName: '借刀杀人', CardId: 1, CardFlower: 3, FirstSkill: skill, IsJinNangCard: true };
  const ui = { Card: card, Activated: true, RollOvered: true };
  const hand = { selectCardContext: { Purpose: 'deal' }, cardUis: [ui] };
  const scene = { SelfSeatUi: { Seat: self, cardContainer: hand },
    seatContainer: { seatUIs: [{ Seat: self }, { Seat: other }] } };
  let result;
  const display = createPeixiuDisplay({ window, scope, game: {} }, () => ({ render(data) { result = data; } }));
  function inspect() {
    display.update(scene, true);
    return [result.routePicks[0][0].id, result.activeFocus?.ids.has(1) ?? false];
  }
  other.reachesSelf = false;
  assert.deepEqual(inspect(), [null, false]);
  other.reachesSelf = true;
  hand.selectCardContext.Purpose = 'discard';
  assert.deepEqual(inspect(), [null, false]);
  hand.selectCardContext.Purpose = 'deal';
  assert.deepEqual(inspect(), [1, true]);
  other.IsDead = true;
  assert.deepEqual(inspect(), [null, false]);
  assert.deepEqual(live.targets, [other]);
  assert.equal(other.UnSelectReason, 7);
  assert.equal(self.UnSelectReason, undefined);
});

function xushaoFixture(t, checks = true) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(Math, 'random', () => 0);
  const scope = new ResourceScope(), previews = new Set(), sent = [];
  class Sprite {
    children = [];
    size() {}
    pos() {}
    addChild(child) { this.children.push(child); child.parent = this; }
    graphics = {
      drawRect() {},
      clear: () => { this.paths = []; },
      drawLine: (x, y, u, v, color, width) => { if (width === 2) this.paths.push([x, y, u, v]); },
      drawCircle() {}, drawPoly() {},
    };
    destroy() { previews.delete(this); this.destroyed = true; }
  }
  class Button extends Sprite {
    InitSkin() {}
    on(event, owner, fn) { if (event === 'click') this.click = fn; }
  }
  const seat = { IsSelf: true }, scene = { SelfSeatUi: { Seat: seat } };
  const board = {
    confirm_btn: new Button(), addChild(node) { node.parent = this; this.panel = node; },
    seat, row: 6, Skill: { ID: 3911 }, parent: {}, matchedIds: [], selectIds: [],
    WordsStr: Array(36).fill(''), gridSkillIdArr: Array(36).fill(0),
    items: Array.from({ length: 36 }, (_, i) => ({ x: i % 6 * 50, y: Math.floor(i / 6) * 50, width: 40, height: 40 })),
    contentSprite: { addChild(node) { node.parent = this; previews.add(node); } },
    onItemDragStart(i) { this.isDraging = true; this.selectIds = [i]; },
    onItemMouseIn(i) { this.selectIds.push(i); },
    onItemDragEnd() { sent.push([...this.selectIds]); this.checkSelectIds?.(); this.selectIds = []; this.isDraging = false; },
  };
  if (checks) board.checkSelectIds = function () { this.selectIds = []; };
  for (const [cells, title, spell] of [[[0,1,2,3], '纠结之心', 699], [[5,11,17,23], '年轻有为', 872]]) {
    cells.forEach((id, i) => { board.WordsStr[id] = title[i]; board.gridSkillIdArr[id] = spell; });
  }
  const stage = { getChildByName: name => name === 'PingJianWindow' ? board : null };
  const runtime = { window: { Laya: { stage, Sprite, Text: Sprite }, setTimeout, clearTimeout }, patch: scope.patch.bind(scope) };
  const scanner = createXushaoAssist(runtime, () => scene, error => { throw error; });
  t.after(() => { scanner.clear(); scope.dispose(); });
  return { board, scanner, sent, scene, scope, previews };
}

for (const checks of [true, false]) test('许劭手动连线与确认、换盘、关闭清理 ' + (checks ? '原生检查' : '直接松手'), t => {
  const { board, scanner, sent, scene, scope, previews } = xushaoFixture(t, checks);
  scanner.onWindow('PingJianWindow');
  const [first] = previews;
  assert.equal(first.mouseEnabled, false);
  assert.equal(first.paths.length, 2);
  board.onItemDragStart(0);
  for (const i of [1, 2, 3]) board.onItemMouseIn(i);
  board.onItemDragEnd(3);
  board.matchedIds.push(8);
  scanner.update(scene);
  t.mock.timers.tick(5000);
  assert.deepEqual(sent, [[0,1,2,3]]);
  board.matchedIds.push(0,1,2,3);
  scanner.update(scene);
  assert.equal(first.paths.length, 1);
  t.mock.timers.tick(999);
  assert.equal(sent.length, 1);
  t.mock.timers.tick(1);
  assert.deepEqual(sent[1], [5,11,17,23]);
  board.WordsStr = [...board.WordsStr];
  scanner.onWindow({ WindowName: 'PingJianWindow' });
  assert.ok(first.destroyed);
  scanner.clear();
  t.mock.timers.tick(3000);
  assert.equal(sent.length, 2);
  assert.equal(previews.size, 0);
  assert.equal(scope.cleanups.length, 0);
});

for (const checks of [true, false]) test('许劭短拖松手清空后不等待无效回执 ' + checks, t => {
  const { board, scanner, sent, scene } = xushaoFixture(t, checks);
  scanner.update(scene);
  board.onItemDragStart(0);
  board.onItemMouseIn(1);
  board.onItemDragEnd(1);
  t.mock.timers.tick(1000);
  assert.deepEqual(sent, [[0,1], [0,1,2,3]]);
});

function crossing(board, modern = true) {
  board.matchedIds = [0, 5];
  board.countdownTimer = { countTween: {}, RemainValue: 5 };
  board.args = [null, { params: [2, 12, 15, 274, 0, 15, 33, 1156, 0, 0] }];
  for (const [cells, word, id] of [[[12,13,14,15], '金璧之才', 265], [[15,21,27,33], '才惠双绝', 3845]]) {
    cells.forEach((cell, i) => { board.WordsStr[cell] = word[i]; board.gridSkillIdArr[cell] = id; });
  }
  if (modern) {
    board.gridSkillIdsArr = board.gridSkillIdArr.map(id => [id]);
    board.gridSkillIdsArr[15].push(265);
    delete board.gridSkillIdArr;
  }
}

for (const modern of [true, false]) test('许劭共字点选只提交一次并保留原始编号 ' + (modern ? '新版' : '旧版'), t => {
  const { board, scanner, sent, scene, previews } = xushaoFixture(t);
  crossing(board, modern);
  const ids = board.gridSkillIdArr;
  let checked;
  board.checkSelectIds = function () {
    checked = this.gridSkillIdsArr?.[15] ?? this.gridSkillIdArr[15];
    this.selectIds = [];
  };
  scanner.update(scene);
  assert.equal([...previews][0].paths.length, 2);
  t.mock.timers.tick(4000);
  assert.deepEqual(sent, []);
  const panel = board.panel;
  const pick = panel.children.find(node => node.label === '金璧之才 · 默识');
  pick.click();
  pick.click();
  assert.equal(panel.destroyed, true);
  assert.deepEqual(sent, [[12,13,14,15]]);
  assert.deepEqual(checked, modern ? [3845,265] : 265);
  assert.equal(board.gridSkillIdArr, ids);
  if (!modern) assert.equal(ids[15], 3845);
});

test('许劭新版只认列表，缺格补齐后恢复，倒计时结束取消延迟', t => {
  const { board, scanner, sent, scene, previews } = xushaoFixture(t);
  board.matchedIds = [5];
  const groups = board.gridSkillIdsArr = board.gridSkillIdArr.map(id => [id]);
  for (const value of [null, [], [999]]) {
    groups[0] = value;
    scanner.update(scene);
    t.mock.timers.tick(3000);
    assert.deepEqual(sent, []);
  }
  groups[0] = [999,699];
  scanner.update(scene);
  board.countDownEnd = true;
  t.mock.timers.tick(1100);
  assert.equal(previews.size, 0);
  assert.deepEqual(sent, []);
  board.countDownEnd = false;
  scanner.update(scene);
  t.mock.timers.tick(1000);
  assert.deepEqual(sent, [[0,1,2,3]]);
});

test('许劭共字等待备用时间，手选不抢线，最后一秒只连一次', t => {
  const { board, scanner, sent, scene } = xushaoFixture(t);
  crossing(board);
  Object.assign(board.countdownTimer, { RemainValue: .6, reserveTime: 3, reserveTimeBar: { visible: true } });
  scanner.update(scene);
  board.countdownTimer.onReserveTime = true;
  board.isDraging = true;
  scanner.update(scene);
  assert.deepEqual(sent, []);
  board.isDraging = false;
  scanner.update(scene);
  scanner.update(scene);
  assert.deepEqual(sent, [[12,13,14,15]]);
});

test('明牌档位可保存，只接受指定数值，旧设置保留', () => {
  let data = JSON.stringify({ peixiuAssist: false, revealColumns: 42, revealOpacity: '60' });
  const window = { localStorage: { getItem: () => data, setItem: (_, value) => { data = value; } } };
  const settings = createSettings(window);
  assert.equal(settings.get('revealColumns'), 5);
  assert.equal(settings.get('revealOpacity'), 100);
  assert.equal(settings.set('revealOpacity', true), false);
  assert.equal(settings.set('knownHands', 1), false);
  for (const value of [4,5,6,7,8]) assert.equal(settings.set('revealColumns', value), true);
  for (const value of [60,100,80]) assert.equal(settings.set('revealOpacity', value), true);
  const saved = createSettings(window);
  assert.equal(saved.enabled('peixiuAssist'), false);
  assert.equal(saved.get('revealColumns'), 8);
  assert.equal(saved.get('revealOpacity'), 80);
});

test('拖动中不重排手牌，松手后补做一次锁定排序', () => {
  const window = { clearTimeout, Laya: { Event: {} }, localStorage: { getItem: () => '{"mode":"number","locked":true}' } };
  const sort = createHandSort({ window, scope: new ResourceScope(), enabled: () => true, on: () => () => {} });
  let calls = 0;
  const container = { dragCardUi: {}, seat: { SortHandCardsCompare: () => 0 },
    cardUis: [3,2,1].map(id => ({ Card: { CardId: id, CardNumber: id } })),
    SortNormalCards() { calls++; this.cardUis.reverse(); } };
  const scene = { SelfSeatUi: { sortCardBtn: { on() {}, off() {} }, sortCardHandler() {}, cardContainer: container } };
  sort.update(scene);
  container.dragCardUi = null;
  container.dragIng = true;
  sort.update(scene);
  assert.equal(calls, 0);
  container.dragIng = false;
  sort.update(scene); sort.update(scene);
  assert.equal(calls, 1);
  sort.dispose();
});

test('许劭原生字盘暂未接受起手时不会卡在等待回执', t => {
  const { board, scanner, sent, scene } = xushaoFixture(t);
  const start = board.onItemDragStart;
  board.onItemDragStart = () => {};
  scanner.update(scene);
  t.mock.timers.tick(1500);
  assert.deepEqual(sent, []);
  board.onItemDragStart = start;
  scanner.update(scene);
  t.mock.timers.tick(1500);
  assert.deepEqual(sent, [[0,1,2,3]]);
});
