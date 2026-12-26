import { createNative } from './native.js';
import { openLedgerStore, openLedgerSyncCache } from './store.js';
import { createLedgerSync } from './sync.js';
import { BACKUP_RESTORED, SYNC_HISTORY_UPDATED } from '../../shared/sync-paths.js';
import { projectLedgerBalance, projectLedgerProfile } from './sync-model.js';
import { read } from '../../shared/info-runtime.js';
import { YUANBAO, JADE_SEAL, JADE_SHARDS, canAlert, defaultThreshold, integer, goodsDefinitions, isOtherJadeSeal,
  importantItems, totals, prayerSummary, createReconciler } from './model.js';
const uid = win => win.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const noAlerts = Object.freeze([]);
export function createController(ctx, options = {}) {
  const { recordOnly = false, database, getItemName, refreshCachedConfig = false } = options;
  let who = { id: '', nickname: '' }, records = [], instances = new Map(), session = null, loading = false, error = '', configError = '';
  let defs = new Map(), qifu = null, prayer = null, generation = 0, loadedConfig = false;
  let trackedItems = importantItems(defs);
  function setGoods(config) {
    defs = goodsDefinitions(config);
    trackedItems = importantItems(defs);
  }
  const visibleItems = knots => trackedItems.filter(row => row.name !== '如意结' || knots.active.has(Number(row.ID)));
  let configRetry = null;
  const waitingForConfig = reason => /^等待(?:游戏配置数据就绪|客户端资源版本就绪，请稍后刷新|游戏配置解码器就绪)$/.test(String(reason?.message || reason));
  let watch = null;
  const listeners = new Set(), reconcile = createReconciler(), waiting = [], rewards = [];
  const runtimeKey = Symbol.for('sgs.toolbox.ledger.login');
  const runtime = ctx.window[runtimeKey] ||= { account: '', session: null };
  let lastAccount = runtime.account, inventoryReady = true, currencyReady = true;
  let currencyPending = false, currencySample = null, currencySampleAt = 0;
  function beginCurrencyBaseline() {
    currencyReady = false; currencyPending = true; currencySample = null; currencySampleAt = 0;
  }
  function settleCurrencyBaseline() {
    if (!currencyPending) return;
    const count = native.yuanbao(), now = Date.now();
    if (!inventoryReady || !native.inventoryComplete() || count === null) { currencySample = null; currencySampleAt = now; return; }
    if (currencySample !== count) { currencySample = count; currencySampleAt = now; return; }
    // Login populates the wallet in stages. Never persist or compare a partial
    // wallet merely because the unrelated bag response has already arrived.
    if (now - currencySampleAt >= 2000) {
      currencyReady = true; currencyPending = false;
      ledgerSync?.requestLogin();
    }
  }
  const notify = () => { if (ctx.scope.signal.aborted) return; ctx.reportError?.(error || configError || watch?.saveError || ''); for (const fn of [...listeners]) fn(); };
  const fail = e => { if (ctx.scope.signal.aborted) return; error = String(e?.stack || e); notify(); };
  const store = options.store || openLedgerStore(ctx.window, ctx.scope, fail, database);
  const transport = !recordOnly && typeof ctx.devLedgerSync?.available === 'function' ? ctx.devLedgerSync : null;
  const syncCache = options.syncCache ?? (transport && !transport.readHistory && !options.store ? openLedgerSyncCache(ctx.window, ctx.scope, fail) : undefined);
  const ledgerSync = transport && createLedgerSync(ctx, () => native.account().id, notify, syncCache);
  const bindingKey = id => transport?.cacheKey?.(id);
  let ledgerBinding, bindingCache;
  function accountFailure() {
    const expected = generation, id = who.id, key = bindingKey(id);
    return reason => {
      if (!ctx.scope.signal.aborted && generation === expected && who.id === id &&
          native.account().id === id && bindingKey(id) === key) fail(reason);
    };
  }
  function checkSyncBinding() {
    const key = bindingKey(who.id);
    if (key === ledgerBinding) return;
    ledgerBinding = key;
    bindingCache = null;
    ledgerSync?.reset();
    if (!key || !ledgerSync) return;
    for (const row of records) ledgerSync.queue(row, true);
    if (transport.readHistory) void ledgerSync.readCloud(who.id)?.catch(accountFailure());
    if (!syncCache) return;
    const lookup = bindingCache = syncCache.get(key);
    void lookup.then(cached => {
      if (bindingCache === lookup && !ctx.scope.signal.aborted) ledgerSync.restore(cached);
    }, error => { if (bindingCache === lookup) fail(error); }).finally(() => {
      if (bindingCache !== lookup || ctx.scope.signal.aborted) return;
      bindingCache = null;
      notify();
      syncLedger();
    });
  }
  function persist(row) {
    ledgerSync?.queue(row);
    store.put(structuredClone(row)).catch(accountFailure());
  }
  function add(data) {
    if (!who.id || ctx.scope.signal.aborted) return null;
    const row = { id: uid(ctx.window), account: who.id, session: session.id, at: Date.now(), items: [], ...data };
    records.push(row); persist(row); return row;
  }
  function newSession() {
    session = { id: uid(ctx.window), at: Date.now(), incomplete: false };
    runtime.account = who.id; runtime.session = session;
    reconcile.reset(); waiting.length = rewards.length = 0;
  }
  function threshold(id) {
    return ctx.settings?.get('threshold:' + who.id + ':' + id, defaultThreshold(id, defs.get(Number(id))?.name)) ?? defaultThreshold(id, defs.get(Number(id))?.name);
  }
  const downloadStatus = () => transport?.downloadStatus?.(who.id) ?? (transport?.available(who.id) ? 'synced' : 'unbound');
  function showAlerts(count, status) {
    const suffix = status === 'synced' ? ' 云同步已完成，可在详细账本查看流水。'
      : status === 'failed' ? ' 云同步失败，云端流水可能尚未更新。' : '';
    const messages = watch.pendingAlerts.slice(0, count).map(message => message + suffix);
    watch.pendingAlerts = watch.pendingAlerts.slice(count);
    watch.alerts = [...watch.alerts, ...messages];
    for (const message of messages) ctx.notify?.(message);
  }
  function checkAssets() {
    if (recordOnly || !who.id || !session || !ctx.settings) return;
    settleCurrencyBaseline();
    if (watch?.session !== session.id) {
      const saved = ctx.settings.get('balance:' + who.id, {});
      watch = runtime.watch?.session === session.id && runtime.watch.schema === 2 ? runtime.watch : { schema: 2, session: session.id, previous: saved, latest: { ...saved }, changes: {}, warned: {}, alerts: [] };
      runtime.watch = watch;
      watch.pendingAlerts ??= [];
      // Clear outdated seasonal warnings when restoring a hot-loaded session.
      watch.alerts = watch.alerts.filter(message => !message.startsWith('如意结'));
    }
    const knots = native.knots(qifu), rows = visibleItems(knots), now = Date.now();
    const readCount = inventoryReady && native.countReader(), counts = new Map();
    for (const row of rows) {
      const id = Number(row.ID), count = id === YUANBAO ? currencyReady ? native.yuanbao() : null : inventoryReady ? readCount(id) : null;
      counts.set(id, count);
      if (!Number.isSafeInteger(count) || count < 0) continue;
      if (!(id in watch.changes)) {
        const old = watch.previous[id];
        watch.changes[id] = Number.isSafeInteger(old?.count) && (id !== YUANBAO || old.basis === 'all-yuanbao') ? { previous: old.count, count, delta: count - old.count, at: old.at } : null;
      }
      const expiresAt = knots.expires.get(id);
      if (watch.latest[id]?.count !== count || now - (watch.latest[id]?.at || 0) >= 30000 || id === YUANBAO && watch.latest[id]?.basis !== 'all-yuanbao'
        || watch.latest[id]?.expiresAt !== expiresAt) {
        watch.latest[id] = { count, at: now, ...(id === YUANBAO ? { basis: 'all-yuanbao' } : {}), ...(expiresAt ? { expiresAt } : {}) };
        watch.dirty = true;
      }
    }
    const jade = watch.changes[JADE_SEAL], shards = watch.changes[JADE_SHARDS];
    const combined = jade && shards ? { previous: (jade.previous * 10 + shards.previous) / 10, count: (jade.count * 10 + shards.count) / 10, delta: (jade.delta * 10 + shards.delta) / 10, at: Math.min(jade.at || 0, shards.at || 0) } : null;
    watch.combined = combined;
    for (const row of rows) {
      const id = Number(row.ID); if (!canAlert(id, row.name)) continue;
      const change = id === JADE_SEAL ? combined : watch.changes[id];
      const fresh = change && Number.isFinite(change.at) && now >= change.at && now - change.at <= 7 * 86400000;
      if (!fresh || !(change.delta < 0) || watch.warned[id]) continue;
      const limit = threshold(id);
      if (Number.isFinite(limit) && limit > 0 && -change.delta >= limit) {
        watch.warned[id] = true;
        const message = (id === JADE_SEAL ? '玉玺合计（含碎片折算）' : row.name) + '较上次在线减少 ' + (-change.delta) + '，上次 ' + change.previous + ' → 本次 ' + change.count + '，已达到阈值 ' + limit + '，请立即检查账号与物品使用情况。';
        watch.pendingAlerts.push(message);
      }
    }
    if (watch.pendingAlerts.length) {
      const status = downloadStatus();
      if (status === 'unbound' || status === 'failed') showAlerts(watch.pendingAlerts.length, status);
    }
    for (const id of Object.keys(watch.latest)) {
      if (isOtherJadeSeal(id, defs.get(Number(id))?.name)) { delete watch.latest[id]; watch.dirty = true; }
    }
    if (watch.dirty && now >= (watch.retryAt || 0)) {
      try {
        ctx.settings.set('balance:' + who.id, watch.latest);
        watch.dirty = false;
        watch.saveError = '';
      } catch {
        watch.retryAt = now + 30000;
        watch.saveError = '余额未能保存，请检查本机存储空间，稍后自动重试';
      }
    }
    return { knots, rows, counts };
  }
  function seed() {
    if (!inventoryReady) { instances.clear(); return; }
    const snap = native.snapshot();
    instances = new Map(snap.instances.map(i => [i.id, i]));
  }
  function sync() {
    const next = native.account();
    if (next.id === who.id) { who = next; return; }
    ledgerSync?.reset();
    bindingCache = null;
    unresolvedNames.clear();
    who = next; watch = null; records = []; instances.clear(); waiting.length = rewards.length = 0; reconcile.reset(); loading = false; error = ''; generation++;
    ledgerBinding = bindingKey(who.id);
    if (!who.id) { session = null; runtime.account = ''; runtime.session = null; notify(); return; }
    // A changed account cannot reuse the previous account's still-mounted bag
    // or currency model. Wait for its own incoming baseline/notification.
    const requireBaseline = Boolean(lastAccount && (lastAccount !== who.id || !(session || runtime.session)));
    if (requireBaseline) { inventoryReady = false; beginCurrencyBaseline(); }
    else if (!lastAccount) inventoryReady = currencyReady = true;
    if (!native.inventoryComplete()) beginCurrencyBaseline();
    lastAccount = who.id;
    if (runtime.account === who.id && runtime.session) session = runtime.session; else newSession();
    seed(); const expected = generation, id = who.id, cacheKey = bindingKey(id); loading = true;
    const current = () => !ctx.scope.signal.aborted && generation === expected;
    Promise.allSettled([store.list(id, current), cacheKey ? syncCache?.get(cacheKey) : undefined]).then(([saved, cached]) => {
      if (ctx.scope.signal.aborted || generation !== expected) return;
      const merged = new Map((saved.value || []).map(r => [r.id, r])); for (const r of records) merged.set(r.id, r);
      records = [...merged.values()].sort((a, b) => a.at - b.at); loading = false;
      if (ledgerSync) for (const row of records) ledgerSync.queue(row, true);
      if (cacheKey === bindingKey(id)) ledgerSync?.restore(cached.value);
      const failure = saved.reason || cached.reason;
      if (failure) fail(failure);
      else notify();
      syncLedger();
    }).catch(e => { if (generation === expected) { loading = false; fail(e); } });
    notify();
  }
  const itemName = id => defs.get(Number(id))?.name || getItemName?.(id);
  function metadata(id) { return { id, name: itemName(id) || (id === YUANBAO ? '元宝' : `物品 ${id}`) }; }
  const canRecordItem = ({ id, name }) => !isOtherJadeSeal(id, itemName(id) || name);
  function changes(source, stream, items, extra = {}) {
    if (!items.every(i => integer(i.id) && i.id > 0 && Number.isSafeInteger(i.delta))) throw new Error('物品变动字段无效，账本可能有缺口');
    const tracked = items.filter(canRecordItem);
    if (items.length && !tracked.length) return null;
    // Currency has its own authoritative ChangeYB stream.
    items = tracked.filter(i => i.delta && (source === 'DbsCUpdatauserYaunbaoNtf' || i.id !== YUANBAO));
    const id = uid(ctx.window), at = Date.now(), result = source === 'DbsCUpdatauserYaunbaoNtf' ? { items, changes: [] } : reconcile.accept(stream, items, at, id);
    for (const correction of result.changes) {
      // Corrections match recent notifications, not the oldest entries in the archive.
      let row;
      for (let i = records.length - 1; i >= 0; i--) {
        if (records[i].id === correction.recordId) { row = records[i]; break; }
      }
      if (!row) continue;
      let left = correction.delta;
      for (const item of row.items) if (item.id === correction.id && Math.sign(item.delta) === Math.sign(left)) {
        const amount = Math.sign(left) * Math.min(Math.abs(item.delta), Math.abs(left)); item.delta -= amount; left -= amount;
      }
      row.items = row.items.filter(i => i.delta); row.reconciled = true; persist(row);
    }
    if (!result.items.length && !extra.prayerReward) return null;
    return add({ id, at, kind: 'goods', source, ...extra, items: result.items.map(i => ({ ...metadata(i.id), delta: i.delta })) });
  }
  function gap(message = '消息有缺口，期间收入与消耗无法恢复。') {
    sync(); if (!session) return;
    session.incomplete = true; reconcile.reset(); seed();
    add({ kind: 'notice', source: '记录缺口', note: message }); notify();
  }
  function pair() {
    const now = Date.now();
    for (const queue of [waiting, rewards]) while (queue.length && now - queue[0].at > 15000) queue.shift();
    // No transaction ID exists on goods hints. Only link an unambiguous single
    // candidate on both streams, and preserve the correlation basis in the log.
    if (waiting.length !== 1 || rewards.length !== 1) return;
    const draw = waiting.shift(), reward = rewards.shift();
    draw.prayer.matched = true; draw.rewards = reward.items.filter(i => i.delta > 0).map(i => ({ ...i }));
    draw.correlation = '15 秒内唯一成功回包与唯一祈愿台奖励通知'; reward.linkedPrayer = draw.id;
    persist(draw); persist(reward);
  }
  function accept(type, data, sender) {
    sync(); if (!who.id || sender.id !== who.id) return;
    if (type === 'ClientLoginRep') {
      if (data.id !== who.id) return;
      newSession(); inventoryReady = false; beginCurrencyBaseline(); seed(); add({ kind: 'notice', source: type, note: '本次登录开始；仅统计插件观察到的变动。' });
      ledgerSync?.requestLogin();
    } else if (type === 'DbsCcUserGoodslistRep') {
      // Initial/list refresh is a baseline, never income.
      inventoryReady = true;
      for (const i of data.instances) instances.set(i.id, i);
    } else if (type === 'DbsCcUserGoodshintNtf') {
      const row = changes(type, 'hint', data.items, { type: data.type, giver: data.giver, prayerReward: data.type === 2010 });
      if (row?.prayerReward) { rewards.push(row); pair(); }
    } else if (type === 'DbsCcUpdategoodsAttribNtf') {
      if (!integer(data.id) || !integer(data.count)) throw new Error('实例数量无效');
      const old = instances.get(data.id);
      if (old) { changes(type, 'instance', [{ id: old.base, delta: data.count - old.count }]); instances.set(data.id, { ...old, count: data.count }); }
      else gap('收到未知物品实例的数量变动，无法计算该次收支；已重新读取背包基线。');
    } else if (type === 'DbsCcUserDelgoodsNtf') {
      if (data.result !== 1) return;
      const removed = [];
      let missing = false;
      for (const id of data.ids) { const old = instances.get(id); if (old) { removed.push({ id: old.base, delta: -old.count }); instances.delete(id); } else missing = true; }
      changes(type, 'instance', removed);
      if (missing) gap('移除通知包含未观察到基线的物品实例，无法还原其消耗数量。');
    } else if (type === 'DbsCUpdatauserYaunbaoNtf') {
      if (!Number.isSafeInteger(data.delta)) throw new Error('元宝变动字段无效');
      if (!currencyPending) currencyReady = true;
      changes(type, 'currency', [{ id: YUANBAO, delta: data.delta }], { type: data.why });
    } else if (type === 'decodeClientSecretExploreRep') {
      if (data.result !== 0) { add({ kind: 'notice', source: type, note: `祈愿台请求失败，错误码 ${data.result}，不计入次数。` }); }
      else if (integer(data.secId) && data.secId > 0 && integer(data.times) && data.times > 0) {
        const config = prayer?.root?.Common?.find(r => Number(r.Id) === data.secId), itemId = Number(String(config?.Itemid || '').split(',')[0]) || null;
        const row = add({ kind: 'prayer', source: type, prayer: { secId: data.secId, times: data.times, itemId,
          name: config?.Name || `龙珠（活动 ${data.secId}）`, matched: false }, rewards: [] }); waiting.push(row); pair();
      } else gap('祈愿台成功回包缺少活动或次数，未推算次数。');
    }
    checkAssets(); notify();
  }
  const native = createNative(ctx, accept, () => gap());
  let cachedGoods;
  const unresolvedNames = new Set();
  function readCachedGoods() {
    const previousGoods = cachedGoods, previousPrayer = prayer, previousQifu = qifu;
    const goods = read(() => ctx.game.getConfigData('sys_gs_dbs_fs_goodsbaseinfo'));
    if (goods && goods !== cachedGoods) {
      setGoods(goods);
      cachedGoods = goods;
    }
    prayer ||= read(() => ctx.game.getConfigData('ff_tiangong'));
    qifu ||= read(() => ctx.game.getConfigData('ff_qifu_new'));
    if (previousGoods !== cachedGoods || previousPrayer !== prayer || previousQifu !== qifu) notify();
  }
  readCachedGoods();
  let metrics = '';
  sync(); checkAssets();
  function syncLedger(manual = false) {
    checkSyncBinding();
    if (!ledgerSync || !who.id || !transport.available(who.id) || loading || bindingCache || ledgerSync.view().busy) return;
    const activeWatch = watch, pendingAlerts = activeWatch?.pendingAlerts;
    const status = pendingAlerts?.length ? downloadStatus() : undefined;
    if (!manual && status === 'pending') return;
    const alertCount = status === 'synced' ? pendingAlerts.length : 0;
    if (!manual && !ledgerSync.due()) {
      if (!alertCount) return;
      ledgerSync.requestLogin();
    }
    const knots = native.knots(qifu), now = Date.now();
    const balances = visibleItems(knots).map(({ ID, name }) => {
      const id = Number(ID);
      if (name === '如意结' && !(watch?.latest[id]?.expiresAt > now)) return null;
      return projectLedgerBalance({ ...watch?.latest[id], id, name });
    }).filter(Boolean);
    const profile = projectLedgerProfile(who.id, who.nickname, session);
    const knotWindow = knots.confirmed && inventoryReady && native.inventoryComplete() ? { at: now, active: [...knots.active] } : undefined;
    const transfer = ledgerSync.run(who.id, balances, manual, { profile: profile ?? undefined, knotWindow });
    void transfer.then(result => {
      if (!result || !alertCount || ctx.scope.signal.aborted || watch !== activeWatch || watch.session !== session?.id
        || watch.pendingAlerts !== pendingAlerts || native.account().id !== who.id) return;
      const status = downloadStatus();
      if (status === 'pending' || status === 'unbound') return;
      showAlerts(alertCount, status === 'failed' ? status : result);
      notify();
    });
    return transfer;
  }
  ctx.scope.interval(() => {
    sync();
    if (recordOnly || refreshCachedConfig) readCachedGoods();
    if (recordOnly) return;
    const sample = checkAssets(), knots = sample?.knots ?? native.knots(qifu);
    const next = JSON.stringify([who.id, currencyReady, inventoryReady, [...knots.active], knots.known,
      sample ? [...sample.counts] : [native.yuanbao(), ...visibleItems(knots).map(row => [row.ID, native.count(Number(row.ID))])], watch?.alerts]);
    if (metrics !== next) { metrics = next; notify(); }
    syncLedger();
  }, 1000);
  if (transport?.localBackup) ctx.scope.listen(ctx.window, BACKUP_RESTORED, () => {
    ledgerSync.requestLogin();
    syncLedger();
  });
  if (transport?.readHistory) ctx.scope.listen(ctx.window, SYNC_HISTORY_UPDATED, event => {
    if (event.detail?.includes('ledger')) void ledgerSync.readCloud(who.id)?.catch(accountFailure());
  });
  ctx.scope.add(() => { if (session) session.incomplete = true; listeners.clear(); });
  async function load(force = false) {
    if (ctx.scope.signal.aborted || loadedConfig && !force || loadingConfig) return;
    if (configRetry) { configRetry(); configRetry = null; }
    loadingConfig = true; notify();
    const files = ['sys_gs_dbs_fs_goodsbaseinfo', 'ff_qifu_new', 'ff_tiangong'];
    const results = await Promise.allSettled(files.map(file => ctx.game.loadConfigData(file)));
    if (ctx.scope.signal.aborted) return;
    const waiting = results.some(r => r.status === 'rejected' && waitingForConfig(r.reason));
    configError = results.flatMap((r, i) => r.status === 'rejected' && !waitingForConfig(r.reason) ? [`${files[i]}：${r.reason?.stack || r.reason}`] : []).join('\n');
    if (results[0].status === 'fulfilled') setGoods(results[0].value);
    if (results[1].status === 'fulfilled') qifu = results[1].value;
    if (results[2].status === 'fulfilled') prayer = results[2].value;
    loadingConfig = false; loadedConfig = !configError && !waiting; checkAssets(); notify();
    if (waiting) {
      const timer = ctx.scope.timeout(() => { configRetry = null; void load(); }, 2000);
      configRetry = () => clearTimeout(timer);
    }
  }
  let loadingConfig = false;
  function balances(knots, sample) {
    return (sample?.rows ?? visibleItems(knots)).map(row => ({ ...row, count: sample ? sample.counts.get(Number(row.ID)) : !who.id ? null : row.ID === YUANBAO
      ? currencyReady ? native.yuanbao() : null : inventoryReady ? native.count(Number(row.ID)) : null,
    syncedBalance: ledgerSync?.balance(Number(row.ID)), comparison: watch?.changes[row.ID] || null, threshold: threshold(row.ID),
    icon: native.icon(Number(row.ID), row.PicID) }));
  }
  return {
    setThreshold(id, value) {
      if (!who.id || !canAlert(id, defs.get(Number(id))?.name) || !(id === JADE_SEAL ? Number.isSafeInteger(Math.round(value * 10)) && Math.abs(value * 10 - Math.round(value * 10)) < 1e-8 : Number.isSafeInteger(value)) || value < 0 || id === JADE_SHARDS) return false;
      ctx.settings?.set('threshold:' + who.id + ':' + id, value); checkAssets(); notify(); return true;
    },
    detailsChanged() {
      for (const id of unresolvedNames) if (itemName(id)) return true;
      return false;
    },
    getAlerts() { return watch?.alerts || noAlerts; },
    syncLedger() { sync(); checkAssets(); syncLedger(true); },
    async uploadLedger(account) {
      sync();
      if (!account || who.id !== account) throw new Error('当前账号已变更');
      checkAssets();
      const result = await syncLedger(true);
      const view = ledgerSync?.view();
      if (native.account().id !== account) throw new Error('当前账号已变更');
      if (result === 'failed') throw new Error(view.error || '账本上传失败');
      if (result !== 'synced') throw new Error('账本暂不可上传，请稍后重试');
      return view.status;
    },
    dismissAlerts() { if (watch) watch.alerts = noAlerts; notify(); },
    load, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    preview() {
      sync();
      return { who, items: [{ ID: YUANBAO, name: '元宝', count: who.id && currencyReady ? native.yuanbao() : null }] };
    },
    summary({ compact = false } = {}) {
      sync();
      const sample = checkAssets();
      const items = compact && sample ? sample.rows.map(({ ID, name }) => ({ ID, name, count: sample.counts.get(Number(ID)) }))
        : balances(sample?.knots ?? native.knots(qifu), sample);
      return { who, alerts: watch?.alerts || noAlerts, items, loading, error: error || configError || watch?.saveError || '' };
    },
    view({ currentOnly = false } = {}) {
      sync(); const sample = checkAssets(); checkSyncBinding();
      unresolvedNames.clear();
      const namedItems = items => (items || []).filter(canRecordItem).map(i => {
        const name = itemName(i.id);
        if (!name && getItemName && (!i.name || i.name === '物品 ' + i.id)) unresolvedNames.add(i.id);
        return { ...i, name: name || i.name || metadata(i.id).name };
      });
      const hydrated = [];
      for (const row of records) {
        if (currentOnly && row.session !== session?.id) continue;
        const items = namedItems(row.items);
        if (row.kind === 'goods' && row.items?.length && !items.length) continue;
        const record = { ...row, items };
        if (row.prayer) {
          const config = prayer?.root?.Common?.find(c => Number(c.Id) === row.prayer.secId);
          record.rewards = namedItems(row.rewards);
          record.prayer = { ...row.prayer, name: config?.Name || row.prayer.name,
            itemId: Number(String(config?.Itemid || '').split(',')[0]) || row.prayer.itemId };
        }
        hydrated.push(record);
      }
      const current = currentOnly ? hydrated : hydrated.filter(r => r.session === session?.id);
      const sum = totals(current), knots = sample?.knots ?? native.knots(qifu);
      if (!currentOnly && ledgerSync) {
        const localIds = new Set(records.map(row => row.id));
        for (const row of ledgerSync.events()) {
          if (localIds.has(row.id)) continue;
          const items = namedItems(row.items);
          if (row.kind === 'goods' && !items.length) continue;
          hydrated.push({ ...row, account: who.id, items, synced: true,
            ...(row.kind === 'prayer' ? { rewards: [] } : row.type === 2010 ? { prayerReward: true } : {}) });
        }
      }
      return { who, session, records: hydrated, alerts: watch?.alerts || noAlerts, jadeComparison: watch?.combined || null,
        loading, loadingConfig, error: error || configError || watch?.saveError || '', knotsKnown: knots.known,
        sync: ledgerSync ? { ...ledgerSync.view(), bound: Boolean(who.id && transport.available(who.id)) } : undefined,
        items: balances(knots, sample).map(row => ({ ...row, ...(sum.get(Number(row.ID)) || { income: 0, expense: 0 }) })),
        prayers: prayerSummary(current), unmatched: current.filter(r => r.prayerReward && !r.linkedPrayer),
      };
    },
  };
}
