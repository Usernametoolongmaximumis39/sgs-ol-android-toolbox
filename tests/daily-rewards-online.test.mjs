import test from 'node:test';
import assert from 'node:assert/strict';
import { ResourceScope } from '../shared/core/resources.js';
import { Settings } from '../shared/core/storage.js';
import { createNativeAdapter } from '../shared/plugins/daily-rewards/native.js';
import { createRewardsController } from '../shared/plugins/daily-rewards/controller.js';

const attempts = 'account:41:attempts';
function onlineRewards(t) {
  const scope = new ResourceScope();
  t.after(() => scope.dispose());
  const sent = [], storage = new Map(), self = { ClientId: 41 };
  const settings = new Settings({
    getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
  }, 'sgs-toolbox-remake:rewards:');
  const proxy = {
    _events: {},
    on(type, caller, fn) { (this._events[type] ||= []).push({ caller, fn }); },
    off(type, caller, fn) { this._events[type] = this._events[type].filter(item => item.caller !== caller || item.fn !== fn); },
    event(type, data) { this.forward(type, { Protocol: { Data: { ProtoObj: data } } }); },
    forward(type, packet) {
      for (const { caller, fn } of [...this._events[type] || []]) fn.call(caller, packet);
    },
  };
  const online = [600, 900, 1200].map((seconds, i) => ({
    id: 55602 + i, IsNewQusetType: true, HasServerData: true, IsFromServer: true, completeTimes: 0,
    baseVo: { name: '在线奖励', maxComplete: 1, HaveSelectReward: false, CanOneReceive: false,
      prevTask: i ? 55601 + i : 0, TaskRewardItem: [{ ItemName: '银两' }] },
    TaskConditions: [{ reqId: 1, reqType: 6, MaxCount: seconds }],
    CanAward: true, CanRewardCount: 1, HasAward: false,
  }));
  const info = online.map(task => ({
    quest_id: task.id, condition_data: [{ condition_id: 0, condition_cnt: task.TaskConditions[0].MaxCount }],
  }));
  const manager = {
    allTasks: online, GetServerTaskDataByTaskID: id => online.find(task => task.id === id),
    getTaskListFromServer() { proxy.event('decodeUserQuestInfoRep', { info }); },
    UpTaskState(ids) { sent.push(['query', ...ids]); },
  };
  // Discover the native manager via its existing listener. Both task lists
  // expose the same rewards, but only the quest path can validate them.
  proxy.on(107009, manager, () => {});
  const tasks = { allTasks: online, GetServerTaskDataByTaskID: manager.GetServerTaskDataByTaskID,
    RequestTaskAward(...args) { sent.push(['claim', ...args]); } };
  const classes = { TaskManager: tasks, TimerManager: { ServerDate: new Date(2026, 11, 26) } };
  const game = { getClass: name => classes[name], getSelf: () => self, getServerProxy: () => proxy };
  const adapter = createNativeAdapter({ window: {}, game, scope });
  const controller = createRewardsController({ adapter, settings, scope, timeout: 100, poll: 5 });
  controller.options({ automatic: true, sign: false, mail: false, tasks: true, activities: false, welfare: false, codes: false });
  return { sent, settings, self, proxy, online, info, manager, tasks, adapter, controller };
}

test('online rewards use the server snapshot even when the client increments the same object', async t => {
  const f = onlineRewards(t), progress = f.info[0].condition_data[0];
  progress.condition_cnt = 599;
  f.manager.getTaskListFromServer = () => { f.proxy.event(107009, { info: f.info }); progress.condition_cnt++; };
  await f.controller.run();
  assert.deepEqual(f.sent, []);
  assert.equal(f.settings.get(attempts), undefined);
  f.manager.UpTaskState = ([id]) => {
    f.sent.push(['query', id]);
    Object.assign(f.manager.GetServerTaskDataByTaskID(id), { HasAward: true, completeTimes: 1 });
  };
  await f.controller.run();
  assert.deepEqual(f.sent, [55602, 55603, 55604].flatMap(id => [['claim', id, 0, 0], ['query', id]]));
  assert.equal(f.controller.snapshot().confirmed, 3);
  assert.deepEqual(f.controller.snapshot().issues, []);
});

test('only matching server evidence settles saved attempts, without resending', async t => {
  const f = onlineRewards(t);
  f.settings.set(attempts, { day: f.adapter.day(), items: {
    'quest:55602:0': { status: 'unconfirmed' }, 'quest:7003:163': { status: 'interrupted' },
  } });
  const repeat = { quest_id: 7003, complete_cnt: 163 };
  f.info.push(repeat);
  f.info[1].rewarded = true;
  await f.controller.run();
  assert.equal(f.controller.snapshot().issues.length, 2);
  f.info[0].rewarded = true;
  repeat.complete_cnt++;
  await f.controller.run();
  assert.deepEqual(f.controller.snapshot().issues, []);
  assert.deepEqual(Object.values(f.settings.get(attempts).items).map(item => item.status), ['confirmed', 'confirmed']);
  assert.deepEqual(f.sent, []);
});

test('missing or unrelated progress cannot authorize a claim and a query is not a receipt', async t => {
  const f = onlineRewards(t), first = f.info.shift();
  await f.controller.run();
  f.info.push({ quest_id: first.quest_id, condition_data: [{ condition_id: 1, condition_cnt: 600 }] });
  await f.controller.run();
  assert.deepEqual(f.sent, []);
  f.info.pop();
  f.info.push(first);
  await f.controller.run();
  await f.controller.run();
  assert.deepEqual(f.sent, [['claim', 55602, 0, 0], ['query', 55602]]);
  assert.deepEqual(f.controller.snapshot().issues.map(item => item.key), ['quest:55602:0']);
  assert.equal(f.proxy._events.decodeUserQuestInfoRep.length, 0);
  assert.equal(f.proxy._events[107009].length, 1);
  assert.equal(f.proxy._events.decodeUserQuestOpRep.length, 0);
});

test('重制版数字事件和直接转发的回包可以对账，发送端和其他任务的消息无效', async t => {
  const f = onlineRewards(t);
  f.manager.getTaskListFromServer = () => {
    f.proxy.forward(107009, { isSend: true, info: [] });
    f.proxy.forward(107009, { ProtoObj: { info: f.info } });
  };
  f.tasks.RequestTaskAward = id => {
    f.sent.push(id);
    const reply = { quest_id: id, result: 0, op_type: 1 };
    f.proxy.forward(107014, { ...reply, result: 2, is_send: true });
    f.proxy.forward(107014, { ...reply, quest_id: 55604, result: 1 });
    f.proxy.forward(107014, reply);
  };
  await f.controller.run();
  assert.deepEqual(f.sent, [55602]);
  assert.equal(f.controller.snapshot().confirmed, 1);
  assert.equal(f.proxy._events[107014].length, 0);
  assert.equal(f.proxy._events.decodeUserQuestOpRep.length, 0);
  f.info[0].rewarded = 1;
  const prepared = await f.adapter.prepare({ tasks: true });
  assert.equal(prepared.questInfo(55602).rewarded, true);
});

test('older engines can still prepare quests when another category fails to load', async t => {
  const f = onlineRewards(t);
  f.adapter.loadConfig = async () => { throw new Error('unavailable'); };
  const original = Promise.allSettled;
  try {
    Promise.allSettled = undefined;
    const prepared = await f.adapter.prepare({ tasks: true, excludeTrial: true, welfare: true });
    assert.equal(prepared.incomplete, true);
    assert.equal(prepared.questInfo(55602).counts.get(0), 600);
    f.manager.destroyed = true;
    assert.equal(prepared.questInfo(55602), undefined);
  } finally { Promise.allSettled = original; }
});

for (const reason of ['disabled', 'tasks disabled', 'account changed']) {
  test('skip status queries after a claim when ' + reason, async t => {
    const f = onlineRewards(t);
    f.tasks.RequestTaskAward = (...args) => {
      f.sent.push(['claim', ...args]);
      if (reason === 'account changed') f.self.ClientId = 42;
      else f.controller.options(reason === 'disabled' ? { automatic: false } : { tasks: false });
    };
    await f.controller.run();
    assert.deepEqual(f.sent, [['claim', 55602, 0, 0]]);
    assert.equal(f.settings.get(attempts).items['quest:55602:0'].status, 'interrupted');
    assert.equal(f.settings.get('account:42:attempts'), undefined);
    assert.equal(f.proxy._events.decodeUserQuestOpRep.length, 0);
  });
}
