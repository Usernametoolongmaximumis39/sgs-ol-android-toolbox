import { read } from '../../shared/safe-read.js';

export function nativeMethod(object, name, signatures = []) {
  if (name && typeof read(() => object[name]) === 'function') return (...args) => object[name](...args);
  if (!object || !signatures.length) return null;
  const found = new Set();
  for (const owner of [object, read(() => Object.getPrototypeOf(object))]) {
    if (!owner) continue;
    for (const key of Object.getOwnPropertyNames(owner).slice(0, 512)) {
      if (key === 'constructor') continue;
      const fn = Object.getOwnPropertyDescriptor(owner, key)?.value;
      if (typeof fn !== 'function') continue;
      const text = Function.prototype.toString.call(fn);
      if (text.length <= 24000 && signatures.every(signature => text.includes(signature))) found.add(fn);
    }
  }
  if (found.size !== 1) return null;
  const [method] = found;
  return (...args) => Reflect.apply(method, object, args);
}

// The native purchase transport changed from L to G in client 2026111702.
export const purchaseSender = proxy => nativeMethod(proxy, null, ['.OldProtocalToPb()', '.addProtocolToCacheList(', '.CACHE_TYPE_SEND']);

export function purchaseReplies(shop, proxy, itemId, current, rejectionText) {
  const result = event => current() && Number(event?.Protocol?.GoodsBaseID) === itemId ? event.Protocol.Result : undefined;
  return {
    confirmations: [
      { manager: shop, event: 'SHOP_BUY_ITEM', accept: value => current() && Number(Array.isArray(value) ? value[0] : value) === itemId },
      { manager: proxy, event: 'DbsCBuyShopogoodsRep', accept: event => result(event) === 1 },
    ],
    rejections: [{ manager: proxy, event: 'DbsCBuyShopogoodsRep', accept: event => {
      const code = result(event);
      return Number.isInteger(code) && code > 1;
    }, text: rejectionText }],
  };
}
