import { read } from '../../shared/safe-read.js';
// The client keeps newer activity/login rewards in a second quest manager.
// Discover its existing proxy caller; never create one or accept a new quest.
// Recharge progress is already completed and requires no payment at claim time.
const repeatableConditions = new Set([1, 2, 3, 4, 6, 7, 60, 61]);
// REQ_GET_REFINE_STONE is the main quest for owning five-star generals.
const refineStoneCondition = 128;
const conditionType = condition => Number(condition?.reqType ?? condition?._reqType);
const refineClaimProgress = new WeakMap();
const infoEvents = ['decodeUserQuestInfoRep', 107009];
const operationEvents = ['decodeUserQuestOpRep', 107014];

// The remake proxy can forward the decoded protocol or its PB body directly.
function questReply(event) {
  return read(() => {
    const protocol = event?.Protocol ?? event;
    const body = protocol?.Data?.ProtoObj ?? protocol?.ProtoObj ?? protocol;
    if ([event, protocol, body].some(part => part?.isSend || part?.IsSend || part?.is_send)) return;
    return body;
  });
}

function isRefineQuest(task) {
  const conditions = task?.TaskConditions || task?.taskConditions;
  return task?.IsNewQusetType === true && Array.isArray(conditions) && conditions.length === 1 &&
    conditionType(conditions[0]) === refineStoneCondition;
}
export const managerSpecs = {
  ActivityQuestManager: {
    events: [...infoEvents, ...operationEvents, 'decodeUserQuestDelNtf', 107010],
    guard: value => typeof value?.getTaskListFromServer === 'function' && typeof value?.UpTaskState === 'function' && typeof value?.GetServerTaskDataByTaskID === 'function',
  },
};

// Daily login quests can remain absent/stale until the native daily page asks
// for the server list. Refresh the existing manager without accepting quests.
export async function prepareActivityQuests(adapter, selected) {
  if (!selected.tasks || adapter.signal?.aborted || adapter.valid?.() === false) return;
  const manager = adapter.manager('ActivityQuestManager'), proxy = adapter.proxy?.();
  if (typeof manager?.getTaskListFromServer !== 'function') return;
  return new Promise(resolve => {
    const caller = {}; let timer;
    const finish = () => complete();
    const receive = event => {
      const info = questReply(event)?.info;
      if (Array.isArray(info)) complete(info);
    };
    function complete(info) {
      clearTimeout(timer);
      for (const event of infoEvents) proxy?.off?.(event, caller, receive);
      adapter.signal?.removeEventListener('abort', finish);
      if (!info || adapter.signal?.aborted || adapter.valid?.() === false) return resolve();
      // The client reuses the packet's condition objects and increments online
      // time every second. Freeze the server counts before that first tick.
      const records = new Map();
      for (const item of info) {
        if (!Number.isSafeInteger(item?.quest_id) || item.quest_id <= 0) continue;
        const counts = new Map();
        if (Array.isArray(item.condition_data)) for (const row of item.condition_data) {
          if (Number.isSafeInteger(row?.condition_cnt)) counts.set(row.condition_id ?? 0, row.condition_cnt);
        }
        records.set(item.quest_id, { rewarded: item.rewarded === true || item.rewarded === 1, completed: item.complete_cnt, counts });
      }
      resolve(id => adapter.manager('ActivityQuestManager') === manager && !manager.destroyed ? records.get(id) : undefined);
    }
    for (const event of infoEvents) proxy?.on?.(event, caller, receive);
    adapter.signal?.addEventListener('abort', finish, { once: true });
    timer = setTimeout(finish, 800);
    if (adapter.signal?.aborted || adapter.valid?.() === false) return finish();
    try { manager.getTaskListFromServer(); }
    catch { finish(); }
  });
}

export function confirmedQuestAttempt(questInfo, key) {
  const match = /^quest:(\d+):(\d+)$/.exec(key);
  if (!match || !questInfo) return false;
  const record = questInfo(Number(match[1]));
  return record?.rewarded === true || (Number.isSafeInteger(record?.completed) && record.completed > Number(match[2]));
}

// Single online rewards (e.g. 55602–55604) can look ready locally before
// the server agrees. Never spend an attempt on the timer alone.
function onlineCondition(task) {
  const conditions = task?.TaskConditions || task?.taskConditions;
  if (task?.IsNewQusetType === true && Number(task.baseVo?.maxComplete ?? task.baseVo?._maxComplete) === 1 &&
      conditions?.length === 1 && conditionType(conditions[0]) === 6) return conditions[0];
}

export function planActivityQuests(adapter, selected, { rows, nativeMethod, taskSkipReason, reservedIds = [], questInfo }) {
  if (!selected.tasks) return { actions: [], notes: [] };
  const manager = read(() => adapter.manager('ActivityQuestManager'));
  if (!manager) return { actions: [], notes: [] };
  // The ordinary task entry routes new quests to their manager and refreshes
  // special-condition state. Its unique native signature is already audited.
  const ordinary = read(() => adapter.manager('TaskManager'));
  const ordinaryRequest = nativeMethod(ordinary, 'RequestTaskAward', ['TaskRewardSelectWindow']);
  const request = ordinaryRequest ||
    nativeMethod(manager, 'RequestTaskAward', ['quest_id:', 'reward_idx:', 'CLIENT_QUEST_OP_REQ']);
  if (!request) return { actions: [], notes: [{ category: 'tasks', text: '活动任务已就绪，原生领奖入口尚未匹配' }] };
  const live = () => read(() => adapter.manager('ActivityQuestManager')) === manager && manager.destroyed !== true &&
    (!ordinaryRequest || (read(() => adapter.manager('TaskManager')) === ordinary && ordinary.destroyed !== true));
  const actions = [], seen = new Set(reservedIds);
  for (const task of rows(manager.allTasks)) {
    const id = Number(read(() => task?.id ?? task?._id ?? task?.baseVo?.id));
    if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    const current = () => read(() => manager.GetServerTaskDataByTaskID(id));
    const initial = current();
    const before = Number(read(() => initial?.completeTimes));
    if (!Number.isSafeInteger(before) || before < 0) continue;
    const refineQuest = read(() => isRefineQuest(initial)) === true;
    const online = read(() => onlineCondition(initial));
    // LW.CanAward honors alternative conditions, while CanRewardCount returns
    // zero as soon as ANY condition is unfinished. The daily UI uses J(id)
    // (count=0) for a single claim. Keep repeat/batch tasks on their old gate.
    const nativeSingle = value => value?.IsNewQusetType === true &&
      Number(value.baseVo?.maxComplete ?? value.baseVo?._maxComplete) === 1 &&
      Number(value.completeTimes) === 0 && value.CanRewardCount === 0;
    const safe = () => read(() => {
      const value = current(), available = Number(value?.CanRewardCount);
      if (!live() || !value || value.HasServerData !== true || value.IsFromServer === false ||
          !Number.isSafeInteger(available) || (available < 1 && !nativeSingle(value))) return false;
      if (online) {
        const condition = onlineCondition(value), record = questInfo?.(id);
        const target = Number(condition?.MaxCount), seconds = record?.counts.get(Number(condition?.reqId ?? 1) - 1);
        if (!record || record.rewarded || (record.completed ?? 0) !== before ||
            !Number.isSafeInteger(target) || target <= 0 || !(seconds >= target)) return false;
      }
      if (refineQuest) {
        // The native success handler increments completeTimes before its
        // quest-info request replaces condition_data with the remaining progress.
        const progress = value.condition_data;
        return isRefineQuest(value) && available > 0 && Array.isArray(progress) && progress.length > 0 &&
          refineClaimProgress.get(value) !== progress && !taskSkipReason(value, { allowRepeat: true });
      }
      const reason = taskSkipReason(value);
      if (!reason) return true;
      if (reason !== '多次奖励需手动处理') return false;
      const originalConditions = value.TaskConditions || value.taskConditions;
      const conditions = rows(originalConditions, 64);
      if (!Array.isArray(originalConditions) || originalConditions.length > 64 || !conditions.length ||
          !conditions.every(condition => repeatableConditions.has(conditionType(condition)))) return false;
      return !taskSkipReason(value, { allowRepeat: true });
    }) === true;
    if (!safe()) continue;
    const eligible = () => read(() => {
      if (!safe() || Number(current()?.completeTimes) !== before) return false;
      const prev = Number(current()?.baseVo?.prevTask);
      return !prev || manager.GetServerTaskDataByTaskID(prev)?.HasAward === true || adapter.manager('TaskManager')?.GetServerTaskDataByTaskID(prev)?.HasAward === true;
    }) === true;
    const proxy = read(() => adapter.proxy?.());
    const matches = event => {
      const packet = questReply(event);
      return packet && Number(packet.quest_id) === id && packet.op_type === 1 ? packet : null;
    };
    const name = read(() => current()?.baseVo?.name ?? current()?.baseVo?._name);
    actions.push({ key: `quest:${id}:${before}`, category: 'tasks', workflowGroup: `quest:${id}`, label: typeof name === 'string' && name.trim() ? `${name.trim().slice(0, 120)}（任务 ${id}）` : `活动任务 ${id}`, manager,
      rewards: () => current()?.baseVo?.TaskRewardItem ?? current()?.baseVo?.taskRewardItem ?? current()?.TaskRewardItem,
      eligible,
      done: () => live() && read(() => current()?.HasAward === true || Number(current()?.completeTimes) > before) === true,
      refreshClaimState: () => { if (live()) manager.UpTaskState?.([id]); },
      send: () => {
        if (!eligible()) return false;
        const value = current();
        if (refineQuest) {
          refineClaimProgress.set(value, value.condition_data);
          return request(id, 0, value.baseVo.CanOneReceive ? 1 : 0);
        }
        return request(id, 0, nativeSingle(value) || (online && value.baseVo.CanOneReceive === false) ? 0 : 1);
      },
      confirmations: proxy ? operationEvents.map(event => ({ manager: proxy, event, accept: reply => matches(reply)?.result === 0 })) : [],
      rejections: proxy ? operationEvents.map(event => ({ manager: proxy, event, accept: reply => {
        const result = matches(reply)?.result;
        return Number.isInteger(result) && result > 0;
      } })) : [],
    });
  }
  return { actions, notes: [] };
}
