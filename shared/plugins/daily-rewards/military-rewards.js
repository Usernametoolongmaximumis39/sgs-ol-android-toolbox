import { read } from '../../shared/safe-read.js';
// Official ff_task_daily schema and the native per-tier claim methods.
// Read current server time/points/owned rights; never activate or buy a pass.
const positive = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
const list = value => Array.isArray(value) ? value.slice(0, 4096) : [];
const has = (value, id) => Array.isArray(value) && value.some(item => Number(item) === id);
const rewardCache = new WeakMap();
function time(value) {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(String(value));
  if (!match) return NaN;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6])).getTime();
}
function root(adapter) { return read(() => adapter.config('ff_task_daily.sgs').root); }
function currentSeason(adapter, field) {
  const now = read(() => adapter.manager('TimerManager').ServerDate?.getTime());
  if (!Number.isFinite(now)) return null;
  return list(root(adapter)?.[field]).find(row => positive(row.id) && positive(row.reward) && time(row.stime) < now && now < time(row.etime));
}
export function confirmedJieyueAttempt(adapter, key) {
  const tier = /^activity:new-jd:tier:(\d+):(\d+):([01])$/.exec(key);
  if (!tier || Number(currentSeason(adapter, 'newbp')?.id) !== Number(tier[1])) return false;
  const activity = adapter.manager('ActivityManager');
  return has(tier[3] === '1' ? activity?.NewJDHaveRewardList_bp : activity?.NewJDHaveRewardList, Number(tier[2]));
}

const claimLists = {
  jd: { request: 'SendGetJDInfoReq', event: 'JD_INFO_SUC', free: 'JDHaveRewardList', premium: 'JDHaveRewardList_bp', owned: 'hadBuyJD' },
  'new-jd': { request: 'SendGetNewJDInfoReq', event: 'NEW_JD_INFO_SUC', free: 'NewJDHaveRewardList', premium: 'NewJDHaveRewardList_bp', owned: 'hadBuyNewJD' },
};

// Both native lists are replaced, including empty lists, after their final packets.
export async function syncMilitaryLists(adapter, kind, { signal, valid, timeout = 2500 }) {
  const { request, event, free, premium, owned } = claimLists[kind];
  const manager = adapter.manager('ActivityManager');
  const season = currentSeason(adapter, kind === 'jd' ? 'dailytask' : 'newbp');
  if (typeof manager?.[request] !== 'function') return { manager, season, free: false, premium: false };
  const previousFree = manager[free], previousPremium = manager[premium];
  return new Promise(resolve => {
    const caller = {};
    const fresh = (current, previous) => Array.isArray(current) && current !== previous;
    const result = () => ({
      manager, season, free: fresh(manager[free], previousFree), premium: fresh(manager[premium], previousPremium),
    });
    const finish = () => {
      clearTimeout(timer);
      manager.off?.(event, caller, check);
      signal?.removeEventListener('abort', finish);
      resolve(result());
    };
    const check = () => {
      const state = result();
      if (!valid() || (state.free && (!manager[owned] || state.premium))) finish();
    };
    const timer = setTimeout(finish, timeout);
    signal?.addEventListener('abort', finish, { once: true });
    manager.on?.(event, caller, check);
    if (signal?.aborted || !valid()) return finish();
    try { manager[request](); check(); } catch { finish(); }
  });
}
function rewards(adapter, field, group) {
  const config = root(adapter), source = config?.[field];
  if (!Array.isArray(source)) return [];
  let indexed = rewardCache.get(source);
  if (!indexed || indexed.abbreviation !== config.abbreviation) {
    const fields = new Map(list(config.abbreviation).map(row => [row.Short, row.Long])), groups = new Map();
    // The official old military table already exceeds 4,096 historical rows.
    for (const raw of source.slice(0, 100000)) {
      const row = Object.fromEntries(Object.entries(raw).map(([key, value]) => [fields.get(key) || key, value]));
      const id = Number(row.teamid), entries = groups.get(id) || [];
      entries.push(row); groups.set(id, entries);
    }
    indexed = { abbreviation: config.abbreviation, groups }; rewardCache.set(source, indexed);
  }
  return indexed.groups.get(group) || [];
}
function item(value) {
  if (typeof value !== 'string') return null;
  const pair = value.split(',').map(Number);
  return pair.length === 2 && positive(pair[0]) && positive(pair[1]) ? { ItemID: pair[0], ItemNum: pair[1] } : null;
}

const judianTier = /^activity:jd:tier:(\d+):(\d+):([01])$/;
function judianLabel(row, premium) {
  // Match the native reward panel's PointLevel. The claim ID stays unchanged.
  const level = Number(row.point) / (Number(row.teamid) <= 109 ? 50 : 100);
  return `军典 ${level} 级${premium ? '豪华' : '免费'}奖励`;
}

export function describeJudianAttempt(adapter, key) {
  const tier = judianTier.exec(key);
  if (!tier) return null;
  const season = currentSeason(adapter, 'dailytask');
  if (Number(season?.id) !== Number(tier[1])) return null;
  const row = rewards(adapter, 'dailyreward', Number(season.reward)).find(row => Number(row.id) === Number(tier[2]));
  if (!row) return null;
  const premium = tier[3] === '1', value = row[premium ? 'ffitem' : 'item'];
  const empty = value == null || typeof value === 'string' && (value.trim() === '' || /^\s*0(?:\s*,\s*\d+)?\s*$/.test(value));
  return { label: judianLabel(row, premium), excluded: empty };
}

export function confirmedJudianAttempt(adapter, key, synced) {
  const tier = judianTier.exec(key);
  if (!tier || Number(synced?.season?.id) !== Number(tier[1]) || currentSeason(adapter, 'dailytask') !== synced.season) return false;
  const track = tier[3] === '1' ? 'premium' : 'free';
  return synced[track] && synced.manager === adapter.manager('ActivityManager') && has(synced.manager[claimLists.jd[track]], Number(tier[2]));
}

const shanheInfoEvent = 'ROGUE_BP_INFO_SUC';
const shanheList = paid => paid ? 'RogueBPHaveRewardList_bp' : 'RogueBPHaveRewardList';

export async function syncShanheRewards(adapter, activity) {
  const state = adapter.shanheState;
  if (!state || typeof activity?.ReqRogueBPInfo !== 'function') return;
  state.snapshot = null;
  const season = currentSeason(adapter, 'roguebp'), owner = adapter.account();
  if (!season || !owner || activity.IsRogueBPInPeriod?.() !== true ||
      !Array.isArray(root(adapter)?.roguereward) || adapter.signal?.aborted || adapter.valid?.() === false) return;
  const free = activity.RogueBPHaveRewardList, paid = activity.RogueBPHaveRewardList_bp;
  await new Promise(resolve => {
    const caller = {};
    const finish = () => {
      clearTimeout(timer);
      activity.off?.(shanheInfoEvent, caller, check);
      adapter.signal?.removeEventListener('abort', finish);
      resolve();
    };
    const check = () => {
      const period = activity.RogueBPPeriodId;
      if (adapter.signal?.aborted || adapter.valid?.() === false || adapter.account() !== owner) return finish();
      if (activity.RogueBPQuerySucceeded !== true || !positive(period) ||
          !Array.isArray(activity.RogueBPHaveRewardList) || activity.RogueBPHaveRewardList === free ||
          !Array.isArray(activity.RogueBPHaveRewardList_bp) || activity.RogueBPHaveRewardList_bp === paid) return;
      state.snapshot = { owner, activity, season, period };
      finish();
    };
    const timer = setTimeout(finish, 800);
    activity.on?.(shanheInfoEvent, caller, check);
    adapter.signal?.addEventListener('abort', finish, { once: true });
    if (adapter.signal?.aborted || adapter.valid?.() === false) return finish();
    try { activity.ReqRogueBPInfo(); } catch { finish(); }
  });
}

function currentShanhe(adapter, activity) {
  const snapshot = adapter.shanheState?.snapshot;
  if (!snapshot || snapshot.activity !== activity || adapter.signal?.aborted || activity.destroyed === true ||
      snapshot.owner !== adapter.account() || adapter.manager('ActivityManager') !== activity ||
      activity.RogueBPQuerySucceeded !== true || snapshot.period !== activity.RogueBPPeriodId ||
      activity.IsRogueBPInPeriod?.() !== true || currentSeason(adapter, 'roguebp') !== snapshot.season) return null;
  return snapshot;
}

export function confirmedShanheAttempt(adapter, key) {
  const tier = /^activity:shanhe:tier:(\d+):(\d+):([01])$/.exec(key);
  if (!tier) return false;
  const activity = adapter.manager('ActivityManager');
  const snapshot = currentShanhe(adapter, activity);
  return Number(snapshot?.period) === Number(tier[1]) && has(activity[shanheList(tier[3] === '1')], Number(tier[2]));
}

export function planShanheRewards(adapter, activity) {
  const snapshot = currentShanhe(adapter, activity);
  if (!snapshot || typeof activity.SendGetRogueBPRwdReq !== 'function') return [];
  const actions = [], group = Number(snapshot.season.reward);
  const samePeriod = () => currentShanhe(adapter, activity) === snapshot;
  for (const row of rewards(adapter, 'roguereward', group)) for (const paid of [false, true]) {
    const id = Number(row.id), threshold = Number(row.point), field = shanheList(paid);
    const reward = item(paid ? row.ffitem : row.item);
    // The zero-point premium slot advertises a pass privilege, not a claim.
    if (!positive(id) || row.point == null || row.point === '' || !Number.isSafeInteger(threshold) || threshold < 0 ||
        !reward || (paid && threshold === 0)) continue;
    const eligible = () => {
      const score = activity.RogueBPScore;
      return samePeriod() && Number.isSafeInteger(score) && score >= threshold &&
        (paid ? activity.HadBuyRogueBP === true : typeof activity.HadBuyRogueBP === 'boolean') &&
        Array.isArray(activity[field]) && !has(activity[field], id);
    };
    if (!read(eligible)) continue;
    actions.push({ key: `activity:shanhe:tier:${snapshot.period}:${id}:${Number(paid)}`, category: 'activities',
      label: `山河行牒第 ${id} 档${paid ? '进阶' : '免费'}奖励`, manager: activity, rewards: () => reward, eligible,
      done: () => samePeriod() && has(activity[field], id), skipUnsent: true,
      send: () => eligible() ? activity.SendGetRogueBPRwdReq(id, paid, false) : false,
    });
  }
  return actions;
}

export function planMilitaryRewards(adapter, activity) {
  const actions = [], notes = [], handled = new Set();
  for (const [kind, label, seasons, table, flag, lowList, highList, owned, send, scoreId] of [
    ['jd', '军典', 'dailytask', 'dailyreward', 'HasJDRewardRed', 'JDHaveRewardList', 'JDHaveRewardList_bp', 'hadBuyJD', 'SendGetJDRewardReq', 11981101],
    ['new-jd', '节钺令', 'newbp', 'newdailyreward', 'HasNewJDRewardRed', 'NewJDHaveRewardList', 'NewJDHaveRewardList_bp', 'hadBuyNewJD', 'SendGetNewJDRewardReq', 11987201],
    ['ddz-tll', '屯粮令', 'battletask', 'dailyreward', 'HasDDZTLLRewardRed', 'DDZBattleRewardList', 'DDZBattleAwardBpList', 'HadBuyDDZTLL', 'SendDDZTLLAwardReq', null],
  ]) {
    if (typeof activity?.[send] !== 'function') continue;
    // Older adapters without this table can retain the original native batch
    // path, where the common exclusion gate still rejects unknown contents.
    if (!Array.isArray(root(adapter)?.[seasons]) || !Array.isArray(root(adapter)?.[table])) continue;
    handled.add(kind);
    const season = currentSeason(adapter, seasons);
    if (!season) { notes.push({ category: 'activities', text: `${label}当期配置或服务器时间尚未就绪` }); continue; }
    const group = Number(season.reward), seasonId = Number(season.id);
    const sameSeason = () => { const value = currentSeason(adapter, seasons); return adapter.manager('ActivityManager') === activity && Number(value?.id) === seasonId && Number(value?.reward) === group; };
    const request = claimLists[kind]?.request;
    const points = () => Number(read(() => kind === 'ddz-tll' ? activity.DDZBattlePoint : adapter.manager('GameGoodsManager').GetGoodsNumByBaseID(scoreId)));
    for (const row of rewards(adapter, table, group)) for (const high of [false, true]) {
      const id = Number(row.id), field = high ? highList : lowList, rewardField = high ? 'ffitem' : 'item';
      if (!positive(id) || !item(row[rewardField]) || row.point == null || row.point === '') continue;
      const current = () => rewards(adapter, table, group).find(value => Number(value.id) === id);
      const eligible = () => {
        const value = current(), threshold = Number(value?.point), count = points();
        return sameSeason() && activity[flag] === true && !!item(value?.[rewardField]) && value.point != null && value.point !== '' && Array.isArray(activity[field]) &&
          Number.isFinite(count) && Number.isSafeInteger(threshold) && threshold >= 0 && count >= threshold &&
          (!high || activity[owned] === true) && !has(activity[field], id);
      };
      if (!read(eligible)) continue;
      actions.push({ key: `activity:${kind}:tier:${seasonId}:${id}:${Number(high)}`,
        category: 'activities', label: kind === 'jd' ? judianLabel(row, high) : `${label}第 ${id} 档${high ? '豪华' : '免费'}奖励`, manager: activity,
        rewards: () => item(current()?.[rewardField]), eligible,
        done: () => sameSeason() && has(activity[field], id), skipUnsent: true,
        ...(request && typeof activity[request] === 'function' ? {
          refreshClaimState: () => { if (sameSeason()) activity[request](); },
        } : {}),
        send: () => eligible() ? activity[send](id, high, false) : false,
      });
    }
  }
  return { actions, notes, handled };
}
