import { CARDS, queryCards, validateCard } from '@toolbox/src/plugins/recharge/legacy-cards.js';
import { ResourceScope } from '@toolbox/src/core/resources.js';
import { Settings } from '@toolbox/src/core/storage.js';
import { findNativeListenerOwner } from '@toolbox/src/shared/native-manager.js';

const protocols = { ClientPrivilegeInfoRep: 29228, ClientPrivilegeDataRep: 29230, ClientPrivilegeRewardNtf: 29233 };
const types = [2, 3];

function transport(proxy) {
  if (typeof proxy?.AddEventListener === 'function' && typeof proxy.RemoveEventListener === 'function') {
    return {
      on: (event, ...args) => proxy.AddEventListener(protocols[event], ...args),
      off: (event, ...args) => proxy.RemoveEventListener(protocols[event], ...args),
    };
  }
  if (typeof proxy?.on === 'function' && typeof proxy.off === 'function') return proxy;
}

export function installLegacyCards(runtime, game, inLobby) {
  const scope = new ResourceScope();
  const store = new Settings(runtime.window.localStorage, 'sgsol-toolbox:remake-test:legacy-cards:');
  const listeners = new Set();
  const sent = new Set();
  let session, pending, busy = false, status = '';

  const account = () => String(game.getSelf()?.ClientId || '');
  const notify = message => runtime.dispatcher?.ShowTextPrompt?.(message);
  const snapshot = () => ({
    ready: !!session && inLobby() && session.proxy.ConnectedSucess1 !== false, busy, status, confirming: !!pending,
    cards: types.map(type => ({
      type, ...CARDS[type], active: session?.states.get(type), remind: session?.reminders[type] === true,
    })),
  });
  const emit = () => { for (const listener of listeners) listener(snapshot()); };
  const setStatus = message => { status = message; emit(); };

  function refresh() {
    const id = account();
    const proxy = id ? game.getServerProxy() : null;
    if (id === (session?.id ?? '') && proxy === (session?.proxy ?? null)) return session;
    session?.scope.dispose();
    pending = null;
    busy = false;
    status = '';
    session = null;
    const bus = transport(proxy);
    if (id && bus) {
      const current = session = {
        id, proxy, bus, scope: new ResourceScope(), states: new Map(), notified: new Set(),
        reminders: store.get(id, {}) || {}, requested: false,
      };
      const listen = (event, accept) => {
        const handler = packet => {
          if (session !== current || account() !== id || game.getServerProxy() !== proxy) return;
          for (const row of accept(packet?.Protocol)) {
            const { type, bActive } = row ?? {};
            if (!types.includes(type) || ![true, false, 0, 1].includes(bActive)) continue;
            current.states.set(type, Boolean(bActive));
            if (bActive) current.notified.delete(type);
            else if (current.reminders[type] && !current.notified.has(type)) {
              current.notified.add(type);
              notify(`${CARDS[type].name}已到期或未开通`);
            }
          }
          emit();
        };
        bus.on(event, current, handler);
        current.scope.add(() => bus.off(event, current, handler));
      };
      listen('ClientPrivilegeDataRep', data => data?.code === 0 && Array.isArray(data.datas) ? data.datas : []);
      listen('ClientPrivilegeRewardNtf', data => data?.userData ? [data.userData] : []);
    }
    emit();
    return session;
  }

  function welfare(current) {
    if (current.welfare && !current.welfare.destroyed) return current.welfare;
    return current.welfare = findNativeListenerOwner(current.proxy,
      ['ClientPrivilegeInfoRep', 'ClientPrivilegeDataRep', 29228, 29230],
      value => !value?.destroyed && typeof value?.SendClientPrivilegeInfoReq === 'function'
        && typeof value.SendClientPrivilegeDataReq === 'function');
  }

  function tick() {
    const current = refresh();
    if (current && !current.requested && !busy && inLobby() && current.proxy.ConnectedSucess1 !== false
      && types.some(type => current.reminders[type])) {
      const owner = welfare(current);
      if (owner) {
        current.requested = true;
        try { owner.SendClientPrivilegeDataReq(); }
        catch (error) { setStatus(error?.message || '旧卡状态查询失败'); }
      }
    }
  }

  function active(current) {
    return !scope.closed && refresh() === current && inLobby() && current.proxy.ConnectedSucess1 !== false;
  }

  async function run(current, operation) {
    busy = true;
    setStatus('正在查询旧卡状态…');
    try {
      const owner = welfare(current);
      if (!owner) throw new Error('旧卡原生接口尚未就绪');
      const result = await queryCards(current.bus, owner, current.scope.signal);
      if (active(current)) operation(result);
      else if (!scope.closed && session === current) setStatus('');
    } catch (error) {
      if (!scope.closed && session === current) setStatus(error?.message || '旧卡操作失败');
    } finally {
      if (!scope.closed && session === current) { busy = false; emit(); }
    }
  }

  function checkout(current, type, result) {
    const card = validateCard(type, result.info, result.data);
    const context = runtime.game;
    const method = context.IsLayaMobilePcWeb || context.IsLayaMiniGame || (context.IsLayaMobile && context.IsApp) ? 'AppDirectReq'
      : context.IsLayaClassic || context.IsU3dPCWeb ? 'WebDirectReq' : null;
    const buyer = method && findNativeListenerOwner(current.proxy, ['ClientDirectPurchaseRep', 23965],
      value => !value?.destroyed && typeof value?.[method] === 'function');
    if (!buyer) throw new Error('当前渠道的原生直购入口尚未就绪');
    const key = `${current.id}:${type}`;
    if (sent.has(key)) throw new Error('本次已调起该卡直购，请先在游戏内核对订单');
    sent.add(key);
    buyer[method](card.id, 1);
    setStatus('已请求游戏原生直购，请在游戏内核对订单');
  }

  scope.interval(() => { tick(); emit(); }, 1000);
  runtime.cleanup(() => {
    scope.dispose();
    session?.scope.dispose();
    listeners.clear();
    pending = null;
  });
  tick();
  return {
    snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    setReminder(type) {
      const current = refresh();
      if (!current || !types.includes(type)) return;
      const reminders = { ...current.reminders, [type]: !current.reminders[type] };
      try { store.set(current.id, reminders); }
      catch { setStatus('到期提醒保存失败'); return; }
      current.reminders = reminders;
      current.requested = false;
      if (reminders[type]) current.notified.delete(type);
      tick();
      emit();
    },
    select(type) {
      const current = refresh();
      if (!current || !active(current) || busy || !types.includes(type)) return;
      pending = null;
      void run(current, result => {
        const card = validateCard(type, result.info, result.data);
        if (sent.has(`${current.id}:${type}`)) throw new Error('本次已调起该卡直购，请先在游戏内核对订单');
        const dispatcher = runtime.dispatcher;
        if (typeof dispatcher?.ShowConfirmBtnLabel !== 'function') throw new Error('游戏确认窗口尚未就绪');
        const confirmation = pending = {};
        const clear = () => { if (pending === confirmation) { pending = null; emit(); } };
        dispatcher.ShowConfirmBtnLabel('继续直购',
          `${card.name} ¥${card.price / 100}。旧卡可能无法激活或领取奖励，退款与最终金额以游戏为准。`,
          confirmation, () => {
            if (pending !== confirmation || busy || !active(current)) return;
            clear();
            void run(current, fresh => checkout(current, type, fresh));
          }, '取消', '', clear);
        setStatus('');
      });
    },
  };
}
