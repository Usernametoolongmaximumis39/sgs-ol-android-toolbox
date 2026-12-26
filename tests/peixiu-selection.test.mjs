import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ResourceScope } from '../shared/core/resources.js';
import { createPeixiuDisplay } from '../shared/plugins/play-assist/peixiu/index.js';
import { readBattle, selectSuit } from '../shared/plugins/play-assist/peixiu/native.js';

function setup(suits) {
  const calls = [], selector = { SelectedCards: [] };
  const context = { Skill: { ID: 4023 }, CardSelector: selector };
  const cards = suits.map((suit, index) => ({ activated: true, selected: false,
    Card: { CardId: index + 1, FlowerOnSeat: suit, Selected: false } }));
  const hand = { selectCardContext: context, areChoosingCard: true, cardUis: cards.slice(), equipCardUis: [] };
  function change(ui, value) {
    calls.push([ui.Card.CardId, value]);
    ui.selected = ui.Card.Selected = value;
    if (value) selector.SelectedCards.push(ui.Card);
    else selector.SelectedCards = selector.SelectedCards.filter(card => card !== ui.Card);
  }
  hand.CardUI_Click = ({ CardUi, Card }) => {
    assert.equal(CardUi.Card, Card);
    change(CardUi, !Card.Selected);
  };
  return { calls, selector, cards, hand, context, change,
    pick: (suit, inverse = false, locks = new Set()) => selectSuit(hand, context, locks, suit, inverse) };
}

test('采风先用卡面点击，平面手牌和装备可走容器点击，点选叠加、整组取消和反选均保留', () => {
  const { calls, cards, hand, change, pick } = setup([1, 1, 3, 3, 3, 1]);
  hand.equipCardUis.push(hand.cardUis.pop());
  cards[0].CardUI_Click = function (event) { assert.equal(event, null); change(this, !this.selected); };
  cards[0].setSelected = cards[0].Card.it = cards[1].Card.$ = () => assert.fail('不应回退');
  cards[3].CanBeSelected = false;
  const locked = new Set([5]);
  pick(1);
  pick(3, false, locked);
  assert.deepEqual(calls, [[1, true], [2, true], [6, true], [3, true]]);
  pick(1);
  assert.deepEqual(cards.map(ui => ui.selected), [false, false, true, false, false, false]);
  pick(3, true, locked);
  assert.deepEqual(cards.map(ui => ui.selected), [true, true, false, false, false, true]);
});

test('采风兼容三代选牌方法，按优先级在牌对象上调用，只有无模型状态的卡面才能直接设置', () => {
  const { calls, cards, hand, change, pick } = setup([1, 1, 1, 1, 1]);
  delete hand.CardUI_Click;
  for (const [index, key] of ['it', '$', 'G'].entries()) {
    const ui = cards[index];
    ui.Card.it = index;
    ui.Card[key] = function (selected) { assert.equal(this, ui.Card); change(ui, selected); };
    if (index < 2) ui.Card.G = () => assert.fail('同张牌只操作一次');
  }
  delete cards[3].Card.Selected;
  cards[3].setSelected = function (value) { change(this, value); delete this.Card.Selected; };
  cards[4].setSelected = () => assert.fail('禁止只改卡面');
  pick(1);
  pick(1);
  assert.deepEqual(calls, [[1, true], [2, true], [3, true], [4, true], [1, false], [2, false], [3, false], [4, false]]);
});

test('采风遇到拒绝、状态不一致、牌容器回收或选择器变化，立即停止后续操作', () => {
  for (const mode of ['refused', 'face', 'selector', 'changeSelector', 'changeContext', 'finished',
    'destroyed', 'cardDestroyed', 'reused', 'removed', 'nextRemoved', 'handDestroyed', 'selectorDestroyed']) {
    const { cards, selector, hand, context, change, pick } = setup([1, 1, 1]);
    let attempts = 0;
    cards[0].CardUI_Click = function () {
      attempts++;
      if (mode === 'refused') return;
      change(this, true);
      if (mode === 'face') this.selected = false;
      if (mode === 'selector') selector.SelectedCards.length = 0;
      if (mode === 'changeSelector') context.CardSelector = {};
      if (mode === 'changeContext') hand.selectCardContext = { ...context };
      if (mode === 'finished') hand.areChoosingCard = false;
      if (mode === 'destroyed') this.destroyed = true;
      if (mode === 'cardDestroyed') this.Card.destroyed = true;
      if (mode === 'reused') this.Card = { ...this.Card };
      if (mode === 'removed') hand.cardUis.shift();
      if (mode === 'nextRemoved') hand.cardUis.splice(1, 1);
      if (mode === 'handDestroyed') hand.destroyed = true;
      if (mode === 'selectorDestroyed') selector.destroyed = true;
    };
    hand.CardUI_Click = () => assert.fail(mode);
    pick(1);
    assert.equal(attempts, 1, mode);
  }
});

test('反选先取消原花色，取消被拒绝时不再选择其他牌', () => {
  const { cards, change, pick, calls } = setup([1, 2]);
  change(cards[0], true);
  cards[0].CardUI_Click = () => {};
  pick(1, true);
  assert.deepEqual(calls, [[1, true]]);
});

test('普通换肤窗口遮挡辅助，窗口关闭或缓存卸载后恢复', () => {
  const { hand } = setup([1]);
  const skin = { _className_: 'ChangeSkinWindow' };
  const layer = { name: 'WindowLayer', _children: [skin] };
  const stage = { _children: [layer] };
  const owner = { parent: stage };
  const dispatcher = { _events: { OPEN_WINDOW: { caller: { WindowInstanceDict: {
    getStringKey: name => name === 'SelectSkinWindow' && owner,
  } } } } };
  const game = {}, scene = { SelfSeatUi: { Seat: { IsSelf: true }, cardContainer: hand } };
  const blocked = () => readBattle({ window: { Laya: { stage } }, game }, scene).modal;
  assert.equal(blocked(), true);
  skin.visible = false;
  assert.equal(blocked(), false);
  game.getDispatcher = () => dispatcher;
  assert.equal(blocked(), true);
  owner.parent = null;
  assert.equal(blocked(), false);
});

test('Conch 无 DOM 时，实际花色按钮支持短按和长按，不重复触发、不接管确定、不跨选择器', async t => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const { outputFiles: [bundle] } = await build({
    absWorkingDir: root, alias: { '@toolbox/src': './shared' }, entryPoints: ['userscript/peixiu/view.mjs'],
    platform: 'node', format: 'esm', bundle: true, write: false,
  });
  const { createRemakePeixiuView } = await import('data:text/javascript;base64,' + Buffer.from(bundle.contents).toString('base64'));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const scope = new ResourceScope();
  t.after(() => scope.dispose());
  class Node {
    children = [];
    addChild(node) { node.parent = this; this.children.push(node); return node; }
    localToGlobal(point) { return { x: point.x + (this.x || 0), y: point.y + (this.y || 0) }; }
    globalToLocal(point) { return point; }
    pos(x, y) { this.x = x; this.y = y; }
    size(w, h) { this.width = w; this.height = h; }
    destroy() { this.destroyed = true; }
    init() {}
    on(type, owner, callback) { this[type] = callback.bind(owner); }
  }
  const stage = new Node(), scene = stage.addChild(new Node());
  stage.size(960, 540);
  const bar = scene.addChild(new Node()), ok = bar.addChild(new Node());
  ok.name = 'btnOK';
  ok.pos(600, 360);
  ok.size(80, 42);
  ok.onClick = () => assert.fail('不得代替玩家确认');
  bar.btns = [ok];
  const { hand, context, calls } = setup([1, 2]);
  scene.SelfSeatUi = { Seat: { IsSelf: true }, cardContainer: hand, buttonBar: bar };
  const Laya = { stage, Sprite: Node, Point: class { constructor(x, y) { this.x = x; this.y = y; } },
    ClassUtils: { _classMap: { SgsAppTabSquareButton: Node } },
    Event: { MOUSE_DOWN: 'down', MOUSE_UP: 'up', MOUSE_OUT: 'out', CLICK: 'click' } };
  const window = { conch: {}, Laya, setTimeout, clearTimeout };
  const display = createPeixiuDisplay({ window, scope, game: { getScene: () => scene } }, createRemakePeixiuView);
  display.update(scene, true);
  const suits = scene.children.find(node => node.name === 'sgs-remake-peixiu')
    .children.find(node => node.name === 'sgs-remake-peixiu-suits');
  const heart = suits.children.find(node => node.name.endsWith('suit-1'));
  assert.equal(heart.enabled, true);
  heart.down(); t.mock.timers.tick(100); heart.up(); heart.click();
  assert.deepEqual(calls, [[1, true]]);
  heart.down(); t.mock.timers.tick(510); heart.up(); heart.click();
  assert.deepEqual(calls, [[1, true], [1, false], [2, true]]);
  heart.down();
  context.CardSelector = { ...context.CardSelector };
  t.mock.timers.tick(510);
  heart.up(); heart.click();
  assert.equal(calls.length, 3);
  heart.down();
  display.clear();
  t.mock.timers.tick(510);
  assert.equal(calls.length, 3);
});
