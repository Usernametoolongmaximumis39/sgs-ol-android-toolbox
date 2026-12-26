import { deliveryQueue } from '../../shared/plugins/poker-lobby/live/cloud-delivery.js';
import { read } from '../../shared/shared/safe-read.js';

// The session can outlive a table, but never an account change or opt-out.
export function createDelivery(ctx, token, identity, channel, valid, notify, onStatus, onQuota) {
  const profile = String(identity).padStart(10, '0');
  const active = () => !ctx.scope?.closed && valid() && /^[0-9]{10}$/.test(profile) &&
    Number(profile) > 0 && String(read(() => ctx.native.account().id)).padStart(10, '0') === profile;
  const queue = deliveryQueue(ctx, token, identity, channel, active, notify, undefined, onStatus, onQuota);
  ctx.scope?.add?.(queue.close);
  return queue;
}
