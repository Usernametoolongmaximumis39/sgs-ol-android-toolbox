import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ResourceScope } from '../shared/core/resources.js';
import { buildConfig, nodePreview } from '../shared/plugins/shanhetu/model.js';
import { createNativeAdapter } from '../shared/plugins/shanhetu/native.js';
import { labelLines } from '../shared/plugins/shanhetu/presentation.js';

const { outputFiles: [bundle] } = await build({
  absWorkingDir: fileURLToPath(new URL('../', import.meta.url)),
  alias: { '@toolbox/src': './shared' }, entryPoints: ['userscript/shanhe.mjs'],
  platform: 'node', format: 'esm', bundle: true, write: false,
});
const { installShanhe } = await import('data:text/javascript;base64,' + Buffer.from(bundle.contents).toString('base64'));

function encounter() {
  const config = buildConfig({
    hd_roguelike: { Root: {
      Level: [], Fight: [], Adventure: [{ ID: 10, effect1: 1, effect2: 2, effect3: 3 }],
      Choose: [
        { effectID: 1, gettype: '1', getitem: '3004', showitem: 1 },
        { effectID: 2, gettype: '3', getitem: '3004' },
        { effectID: 3, gettype: '1', getitem: '1000', getnum: '420' },
      ],
      Spell: [{ id: 3004, spellid: 218 }],
      Tactics: [{ plot: 2100, plotname: '火攻' }],
      General: [{ generalgroup: 3004, generalname: '夏侯惇' }, { generalgroup: 3004, generalname: '其他队友' },
        { generalgroup: 2100, generalname: '同号武将' }],
      RewardGroup: [{ reward: 3004, rewarditem: '随机获取一个史诗技能', abandonmoney: 50 }],
      Other: [{ reward: 1000, rewardname: '铜钱' }],
    } },
    cha_spell: { GameSpells: { spell: [{ a: 218, c: '豹变' }] } },
  });
  const location = { location: 2, event: 10 };
  const chapterData = { curLocation: 1, locations: [location] };
  const events = new Map();
  const manager = {
    AllDatas: { chapterData },
    on: (event, caller, callback) => events.set(event, callback),
    off: event => events.delete(event),
  };
  const native = createNativeAdapter({ game: {} });
  const stop = native.subscribe(manager, () => {});
  const node = () => nodePreview(config, location, native.snapshot(manager), false);
  return { config, chapterData, events, node, stop };
}

test('山河图同号技能、武将、战法和奖励组按选项类型区分，只有奖励组显示弃换金额', t => {
  const { config, node, stop } = encounter();
  t.after(stop);
  assert.deepEqual(labelLines(node()).map(line => line.text), ['① 习得豹变', '② 招募夏侯惇', '③ 铜钱420']);
  assert.deepEqual(node().options.map(option => option.gainDetail.abandonMoney), [null, null, null]);
  config.choices.get('1').getitem = '2100';
  config.choices.get('2').getitem = '999';
  assert.deepEqual(node().options.map(option => option.gain), ['火攻', '未知队友 #999', '铜钱 × 420']);
  Object.assign(config.choices.get('1'), { gettype: '2', getitem: '3004' });
  assert.equal(node().options[0].gainDetail.abandonMoney, 50);
  assert.match(labelLines(node())[0].text, /史诗技能（待揭示）/);
});

test('山河图现场通知和重连快照都按已揭示物品类型显示，换事件后不沿用旧结果', t => {
  const { config, chapterData, events, node, stop } = encounter();
  t.after(stop);
  config.choices.get('1').gettype = '2';
  chapterData.curLocation = 2;
  const data = [{ id: 0, subData: [{ type: 3, id: 3004 }, { type: 2, id: 2100, num: 2 }] },
    { id: 2, subData: [{ type: 1, id: 1000, num: 200 }] }];
  const event = { eventId: 10, eventType: 2 };
  const revealed = ['习得豹变、火攻 × 2', '招募夏侯惇', '铜钱 × 200'];
  events.get('CLIENT_ROGUE_EVENT_SELECT_NTF')({ ...event, data });
  assert.deepEqual(node().options.map(option => option.gain), revealed);
  events.get('CLIENT_ROGUE_EVENT_SELECT_REP')();
  assert.equal(node().options[0].reveal, 'pending');
  chapterData.curEventData = { ...event, EventData: data };
  assert.deepEqual(node().options.map(option => option.gain), revealed);
  chapterData.curEventData.eventId++;
  assert.match(labelLines(node())[0].text, /史诗技能（名称未下发）/);
});

function chooser(t, { modern = true, active = false } = {}) {
  const scope = new ResourceScope();
  t.after(() => scope.dispose());
  const prompts = [], scene = { rlManager: { GeneralPool: { general_change: [4] } } };
  const names = { 1: '曹操', 2: '谋刘备', 3: '孙权', 4: '旧将池' };
  class RogueSelectGeneralWindow {
    parent = active ? {} : null;
    generalUis = [{ CanSwap: true, swapCountText: { visible: true } }];
    enterWindow(pool) { this.parent = {}; return this.UpdateWindow(pool); }
    UpdateWindow(pool) {
      if (modern) this.swapPool = pool;
      else scene.rlManager.GeneralPool = pool;
      return 'native';
    }
  }
  const popup = new RogueSelectGeneralWindow();
  if (modern) popup.swapPool = { general_change: [1, 2] };
  const caller = { GetWindowData: name => name === 'RogueSelectGeneralWindow' && (modern ? { window: popup } : popup) };
  let settings, enabled = true;
  installShanhe({
    scope, scene: () => scene, enabled: key => enabled && key === 'shanheGeneral',
    classes: { RogueSelectGeneralWindow, GeneralCard: { GetInstance: id => ({ CardName: names[id] }) } },
    dispatcher: { _events: { OPEN_WINDOW: { caller } }, ShowTextPrompt: text => prompts.push(text) },
    window: { Laya: { stage: {}, Event: {} }, addEventListener() {}, removeEventListener() {}, clearTimeout },
    patch(target, key, wrap) { if (typeof target?.[key] === 'function') scope.patch(target, key, wrap); },
    on() {}, onSettings(fn) { settings = fn; }, cleanup: fn => scope.add(fn),
  });
  return { popup, prompts, scope, refresh() { settings(); }, toggle(value) { enabled = value; settings(); } };
}

test('特权换将只读当前窗口，合并原生打开和更新，保留重复候选，特权变化时更新提示', async t => {
  const { popup, prompts, refresh } = chooser(t);
  const pool = { general_change: Object.freeze([1, 2, 3, 2]) };
  assert.equal(popup.enterWindow(pool), 'native');
  refresh();
  await Promise.resolve();
  assert.deepEqual(prompts, ['下一次：谋刘备，再下一次：孙权，后续：谋刘备、曹操']);
  popup.UpdateWindow(pool);
  await Promise.resolve();
  refresh();
  assert.equal(prompts.length, 1);
  popup.UpdateWindow({ general_change: [1, 2] });
  await Promise.resolve();
  assert.equal(prompts[1], '下一次：谋刘备，再下一次：曹操');
  popup.generalUis[0].swapCountText.visible = false;
  refresh();
  assert.equal(prompts[2], '可换将为：谋刘备、曹操');
  popup.generalUis[0].swapCountText.visible = true;
  popup.generalUis[0].CanSwap = false;
  refresh();
  assert.equal(prompts.length, 3);
});

test('已打开窗口恢复时忽略旧将池，空池、异常池、关闭或停用期间不提示', async t => {
  const { popup, prompts, scope, refresh, toggle } = chooser(t, { active: true });
  assert.deepEqual(prompts, ['下一次：谋刘备，再下一次：曹操']);
  for (const pool of [null, undefined, { general_change: [] }, { general_change: [0] }]) {
    popup.swapPool = pool;
    refresh();
  }
  popup.UpdateWindow({ general_change: [1] });
  popup.visible = false;
  await Promise.resolve();
  popup.visible = true;
  popup.canChange = false;
  refresh();
  popup.canChange = true;
  popup.UpdateWindow({ general_change: [3] });
  toggle(false);
  await Promise.resolve();
  assert.equal(prompts.length, 1);
  toggle(true);
  assert.equal(prompts[1], '下一次：孙权');
  popup.UpdateWindow({ general_change: [2] });
  scope.dispose();
  await Promise.resolve();
  assert.equal(prompts.length, 2);
});

test('旧客户端没有 swapPool 时沿用原生普通提示，重开窗口才重复同一队列', async t => {
  const { popup, prompts, refresh } = chooser(t, { modern: false });
  const pool = { general_change: [1, 3] };
  popup.enterWindow(pool);
  await Promise.resolve();
  refresh();
  assert.deepEqual(prompts, ['可换将为：孙权、曹操']);
  popup.enterWindow(pool);
  await Promise.resolve();
  assert.deepEqual(prompts, ['可换将为：孙权、曹操', '可换将为：孙权、曹操']);
});
