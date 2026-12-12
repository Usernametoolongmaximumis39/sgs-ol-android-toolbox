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

for (const checks of [true, false]) test('许劭手动连线与确认、换盘、关闭清理 ' + (checks ? '原生检查' : '直接松手'), t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(Math, 'random', () => 0);
  const scope = new ResourceScope(), previews = new Set(), sent = [];
  class Sprite {
    graphics = {
      clear: () => { this.paths = []; },
      drawLine: (x, y, u, v, color, width) => { if (width === 2) this.paths.push([x, y, u, v]); },
      drawCircle() {}, drawPoly() {},
    };
    destroy() { previews.delete(this); this.destroyed = true; }
  }
  const seat = { IsSelf: true }, scene = { SelfSeatUi: { Seat: seat } };
  const board = {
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
  const runtime = { window: { Laya: { stage, Sprite }, setTimeout, clearTimeout }, patch: scope.patch.bind(scope) };
  const scanner = createXushaoAssist(runtime, () => scene, error => { throw error; });
  t.after(() => { scanner.clear(); scope.dispose(); });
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
  const sort = createHandSort({ window, enabled: () => true, on: () => () => {} });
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
