import { findNativeListenerOwner } from '../../shared/native-manager.js';

export const DRAW_REWARD_TYPES = new Set([2000, 2001, 2005, 2013]);
const CHESS_REWARDS = new Set([17, 2005, 2013]); // Chest notification routed through the chess manager, small award, grand prize.
const CHESS_REPLY = 'ClientChessExploreRep';
const CHESS_COOLDOWNS = {
  1: ['oneBtn', /this\.oneBtn\.on\(\s*Laya\.Event\.CLICK\s*,\s*this\s*,\s*this\.oneBtnClick\s*\)/],
  10: ['tenBtn', /this\.tenBtn\.on\(\s*Laya\.Event\.CLICK\s*,\s*this\s*,\s*this\.tenBtnClick\s*\)/],
};

// These child methods are called synchronously by the activity window. Keep
// their native versions available to every other window and any later event.
function during(scopes, run) {
  const originals = [];
  try {
    for (const [object, replacements] of scopes) for (const [key, value] of Object.entries(replacements)) {
      const own = Object.getOwnPropertyDescriptor(object, key);
      Object.defineProperty(object, key, { ...(own || { configurable: true, writable: true }), value });
      originals.push([object, key, own]);
    }
    return run();
  } finally {
    for (const [object, key, own] of originals) {
      if (own) Object.defineProperty(object, key, own);
      else delete object[key];
    }
  }
}

const noop = () => {};

export function createDrawEffects(ctx, { enabled, patch, read, alive, ready, hit, warn }) {
  const active = () => enabled('prob') && !ctx.scope.signal.aborted;
  const timer = () => read(() => ctx.window.Laya.timer);
  let flips = new WeakMap();
  const resets = new Map();
  const canCall = (node, methods) => methods.every(method => typeof node?.[method] === 'function');
  const open = node => alive(node) && !!node.parent && node.visible !== false;
  const runSoon = (node, task) => queueMicrotask(() => {
    if (!active() || !open(node)) return;
    try { task(); } catch (error) { warn(error); }
  });

  function releaseReset(window) {
    const release = resets.get(window);
    if (release) release();
  }

  function finishFlip(window, state) {
    if (flips.get(window) !== state || window.lastCardIds !== state.cards || window.pendingFlipNum !== state.count) return;
    const gift = window.giftItem;
    // The normal completion paths still set the card and gift to their final
    // state and refresh the price and claim queue. The gift has at most two
    // stages, upgrade and reveal.
    during([[gift, { playGiftAnimation: noop }]], () => {
      for (let i = 0; i < state.count; i++) window.afterCardsFlipDone();
      if (gift.effectMode === 'upgrade') gift.onGiftEffectStop();
      if (gift.effectMode === 'open') gift.onGiftEffectStop();
    });
    if (window.goodsPopArmedBySettle) window.releaseGoodsPopAfterSettle();
    window.tryFlushPriceOwned();
    if (window.notOpenNum === 0 && !window._isRequesting && !window.hasActiveFlipChain()
      && window.activityVo?.SessionId === state.session) {
      // The game already schedules a free round reset after settlement.
      // Run that exact callback and keep the reset button busy until its reply.
      window.autoReset();
      timer().runTimer(window, window.autoResetTimerCB);
      window._isRequesting = true;
      // The single-card handler in this client has no guard for a fully
      // revealed round and would otherwise submit the invalid index -1.
      patch(window.oneBtnBG, 'event', null, '', (_button, [event], invoke) => {
        if (event === 'click' && active() && resets.has(window)) return false;
        return invoke();
      });
      // An error or lost reply must still allow the player to retry the reset.
      const timeout = setTimeout(() => releaseReset(window), 3000);
      resets.set(window, () => {
        clearTimeout(timeout);
        resets.delete(window);
        window._isRequesting = false;
      });
    }
    hit('prob');
  }

  function treasure(proto) {
    if (!canCall(proto, ['onUpdateCardsInfo', 'afterCardsFlipDone', 'hasActiveFlipChain', 'unlockAllBtn',
      'playAllCardsOpenEffect', 'schedulePaikuangEarly', 'playAreaOnce', 'lockAllBtnForFlipAnimation',
      'scheduleCoinFly', 'playGiftCoinBurst', 'releaseGoodsPopAfterSettle', 'tryFlushPriceOwned', 'autoReset', 'autoResetTimerCB'])) return;
    patch(proto, 'refreshPaikuangLoops', null, '', (window, _args, invoke) => {
      if (!active() || !Array.isArray(window.cardViews)) return invoke();
      for (const card of window.cardViews) if (card?.paikuangOn) card.setPaikuangLoop(false);
    });
    patch(proto, 'playGiftCoinBurst', null, '', (window, _args, invoke) => {
      if (active() && flips.has(window)) return;
      return invoke();
    });
    patch(proto, 'rollPriceOwned', null, '', (window, _args, invoke) => {
      const price = window.priceRollTxt;
      if (!active() || !flips.has(window) || !canCall(price, ['RollTo'])) return invoke();
      const roll = price.RollTo;
      return during([[price, { RollTo: value => roll.call(price, value, 0) }]], invoke);
    });
    patch(proto, 'onUpdateCardsInfo', null, '', (window, _args, invoke) => {
      releaseReset(window);
      const cards = window.cardViews, gift = window.giftItem, session = window.activityVo?.SessionId;
      if (!active() || !session || !canCall(timer(), ['runTimer']) || window.hasActiveFlipChain()
        || !Array.isArray(cards) || !cards.length || cards.length > 5
        || !cards.every(card => alive(card) && card.cardImg && canCall(card, ['playCardOpenEffect', 'onFlipEffectStop']))
        || !gift?.giftEffect || gift.effectMode || !canCall(gift, ['playGiftAnimation', 'onGiftEffectStop'])) return invoke();

      const state = { session, count: 0 };
      const reveal = card => {
        card.visible = true;
        card.onFlipEffectStop();
        state.count++;
      };
      flips.delete(window);
      const windowEffects = {
        schedulePaikuangEarly: noop,
        playAreaOnce: noop,
        lockAllBtnForFlipAnimation: () => window.unlockAllBtn(),
        scheduleCoinFly: noop,
        playAllCardsOpenEffect: indexes => { for (const index of indexes) reveal(cards[index]); },
      };
      const cardEffects = cards.map(card => [card, { playCardOpenEffect: () => reveal(card) }]);
      const result = during([[window, windowEffects], ...cardEffects], invoke);
      if (state.count) {
        state.cards = window.lastCardIds;
        flips.set(window, state);
        // onUpdateInfo calls updateGiftInfo after onUpdateCardsInfo.
        runSoon(window, () => finishFlip(window, state));
      }
      return result;
    });
    ready('prob');
  }

  function listeners(owner, event) {
    const registered = read(() => owner._events[event]);
    return Array.isArray(registered) ? registered.slice(0, 32) : [registered];
  }

  function isChess(window) {
    const Chess = read(() => ctx.game.getClass('ChessWindow'));
    return typeof Chess === 'function' && window instanceof Chess && open(window) && window.mode === 0 && !!window.vo;
  }

  // Laya captures methods when an activity opens. Substitute the exact Chess
  // listener for this dispatch so toggling the option works in an open window.
  function chessEvent(owner, event, method, replacement, invoke) {
    const changed = [];
    try {
      for (const handler of listeners(owner, event)) {
        const window = handler?.caller;
        if (!isChess(window) || handler.once || handler.method !== window[method]) continue;
        const id = handler._id, original = handler.method;
        const wrapped = (...args) => replacement(window, args, () => Reflect.apply(original, window, args));
        handler.method = wrapped;
        changed.push({ handler, id, original, wrapped });
      }
      return invoke();
    } finally {
      for (const { handler, id, original, wrapped } of changed) {
        if (handler._id === id && handler.method === wrapped) handler.method = original;
      }
    }
  }

  function showChessResult(window, [result], invoke) {
    if (!result || result.id !== window.vo.Id || !Array.isArray(result.chess)
      || !canCall(window, ['updateDataVo', 'updateProp', 'updateChessTime', 'updateChessEffect', 'ShowGetItems'])) return invoke();
    window.updateDataVo();
    window.updateProp();
    window.updateChessTime();
    window.updateChessEffect();
    window.ShowGetItems();
    hit('prob');
  }

  function finishChessCooldown(manager, protocol) {
    const spec = CHESS_COOLDOWNS[protocol?.Times], clock = timer();
    if (!spec || !Array.isArray(clock?._handlers) || !canCall(clock, ['runTimer'])) return;
    const [key, match] = spec;
    for (const { caller: window } of listeners(manager, 'EXPLORE_UPDATE').filter(Boolean)) {
      if (!isChess(window) || window.vo.Id !== protocol.ChessId) continue;
      const button = window[key];
      if (!alive(button)) continue;
      const cooldown = clock._handlers.find(handler => handler.caller === button && !handler.repeat
        && typeof handler.method === 'function' && match.test(Function.prototype.toString.call(handler.method)));
      if (cooldown) clock.runTimer(button, cooldown.method);
    }
  }

  function refresh(proxy) {
    if (!active()) return;
    const manager = findNativeListenerOwner(proxy, [CHESS_REPLY],
      candidate => canCall(candidate, ['ClientChessExploreReq', 'clientChessExploreRep', 'event']));
    if (manager) {
      patch(manager, 'event', null, '', (self, [event], invoke) => {
        if (!active()) return invoke();
        if (event === 'EXPLORE_UPDATE') return chessEvent(self, event, 'showOneGet', showChessResult, invoke);
        if (event === 'BIG_AWARD_UPDATE') return chessEvent(self, event, 'onGetBigAward', (window, [id], original) => {
          if (id !== window.vo.Id || !canCall(window, ['ShowGetItems', 'UpdateFinishIcon'])) return original();
          window.UpdateFinishIcon();
          // The manager sets its reward delay flag after this event returns.
          runSoon(window, () => window.ShowGetItems());
        }, invoke);
        return invoke();
      });
      patch(proxy, 'event', null, '', (_self, [event, reply], invoke) => {
        const result = invoke();
        if (event === CHESS_REPLY && active()) finishChessCooldown(manager, reply?.Protocol);
        return result;
      });
      ready('prob');
    }
    const goods = findNativeListenerOwner(proxy, ['DbsCcUserGoodshintNtf'],
      candidate => canCall(candidate, ['ShowPopGoods', 'userGoodshintNfRep', 'event']));
    if (goods) patch(goods, 'event', null, '', (self, [event, data], invoke) => {
      if (!active() || !Array.isArray(data) || !CHESS_REWARDS.has(data[1])) return invoke();
      if (event === 'GET_AWARD_BY_ACT' && DRAW_REWARD_TYPES.has(data[1])) {
        return chessEvent(self, event, 'checkShowShareWindow', noop, invoke);
      }
      if (event === 'CHESS_BIG_AWARD_REP') {
        return chessEvent(self, event, 'OnBigAwardRep', (window, _args, original) => {
          const result = original();
          if (canCall(window, ['ShowGetItems'])) runSoon(window, () => window.ShowGetItems());
          return result;
        }, invoke);
      }
      return invoke();
    });
  }

  function clear(keepProb) {
    if (keepProb && active()) return;
    flips = new WeakMap();
    for (const window of resets.keys()) releaseReset(window);
  }

  return { treasure, refresh, clear };
}
