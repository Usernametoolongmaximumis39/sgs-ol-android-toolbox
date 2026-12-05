// Native goods notification types for the three passes.
const shanheAwardType = 2061;
const types = { jd: 86, 'new-jd': 2046, shanhe: shanheAwardType };
const methods = { jd: 'SendGetJDRewardReq', 'new-jd': 'SendGetNewJDRewardReq', shanhe: 'SendGetRogueBPRwdReq' };
const shanhePropWindow = 'GetPropSpecialWindow';
export function createMilitaryPopupGuard(ctx, account, now = Date.now) {
  const leases = new Map(), dispatchers = new WeakSet(), managers = new WeakMap(), updateTargets = new WeakSet();
  let sending;
  ctx.scope?.add(() => leases.clear());
  function leased(type) {
    const lease = leases.get(type);
    return lease && !ctx.scope.signal.aborted && lease.owner === account() && now() < lease.until &&
      (type !== shanheAwardType || (lease.activity.HadBuyRogueBP === false && lease.activity.RogueBPPeriodId === lease.period));
  }
  function prepare(kind, activity) {
    const dispatcher = ctx.game.getDispatcher?.();
    if (typeof dispatcher?.event === 'function' && !dispatchers.has(dispatcher)) {
      dispatchers.add(dispatcher);
      // Observe the native open event independently of the opener's method name.
      ctx.scope.patch(dispatcher, 'event', original => function (...args) {
        const [event, data] = args;
        if (event === 'OPEN_WINDOW') {
          if (data?.WindowName === 'OldbackOneClickDrawAwdWin' && data.Data?.[1] === true && leased(Number(data.Data[2]))) return false;
          if (data?.WindowName === shanhePropWindow && data.Data?.[1] === shanheAwardType && leased(shanheAwardType)) return false;
        }
        return Reflect.apply(original, this, args);
      });
    }
    const method = methods[kind], type = types[kind];
    if (activity && typeof activity[method] === 'function') {
      const patched = managers.get(activity) || new Set();
      if (!patched.has(method)) {
        ctx.scope.patch(activity, method, original => function (...args) {
          // A manual claim takes ownership while an automatic reply is pending.
          if (sending !== type) leases.delete(type);
          return Reflect.apply(original, this, args);
        });
        patched.add(method);
        managers.set(activity, patched);
      }
    }
    if (kind === 'shanhe') {
      // The reward manager can update an already visible native reward window.
      const target = ctx.game.getClass?.(shanhePropWindow)?.prototype;
      if (typeof target?.UpdateWindow === 'function' && !updateTargets.has(target)) {
        ctx.scope.patch(target, 'UpdateWindow', original => function (...args) {
          if (args[1] === shanheAwardType && leased(shanheAwardType)) return;
          return Reflect.apply(original, this, args);
        });
        updateTargets.add(target);
      }
    }
    return typeof dispatcher?.event === 'function';
  }
  return (key, activity, send) => {
    const kind = /^activity:(new-jd|jd|shanhe):/.exec(key)?.[1];
    if (!kind || (kind === 'shanhe' && (!key.endsWith(':0') || activity.HadBuyRogueBP === true))) return send();
    if (!ctx.scope?.patch) return kind === 'shanhe' ? false : send();
    if (!prepare(kind, activity) && kind === 'shanhe') return false;
    const type = types[kind], previous = leases.get(type), previousSending = sending;
    leases.set(type, { owner: account(), until: now() + 15000, activity, period: kind === 'shanhe' ? activity.RogueBPPeriodId : null });
    sending = type;
    try {
      const result = send();
      if (result === false) { if (previous) leases.set(type, previous); else leases.delete(type); }
      return result;
    } catch (error) {
      if (previous) leases.set(type, previous); else leases.delete(type);
      throw error;
    } finally { sending = previousSending; }
  };
}
