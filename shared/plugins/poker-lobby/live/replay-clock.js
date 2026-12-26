const clockKey = 'sgs:official-replay:next-v1';
const interval = () => 7000 + Math.floor(Math.random() * 3001);
let nativeBusy = false;

export function canRequestReplay(win) {
  return !!win.navigator?.locks?.request || win.conchConfig?.getOS?.() === 'Conch-android';
}
export function replayWait(win) {
  try {
    const now = Date.now();
    const until = Math.max(Number(win.localStorage.getItem(clockKey)),Number(win.localStorage.getItem(clockKey + ':405')));
    if (Number.isFinite(until) && until > now) return Math.min(until-now,2147483647);
  } catch {}
  return 0;
}

export function nextReplayDelay(win) {
  return replayWait(win) || interval();
}

// The clock is per browser origin and shared by all profiles and tabs.
// Reserve the failure interval before sending, so closing a tab cannot reset it.
export function replayFetch(win, url, options, lookup, current) {
  return replayRequest(win,options.signal,lookup,current,() => win.fetch(url,options));
}

export function replayCooldown(win, after) {
  const at = Date.now(), storage = win.localStorage;
  const wait = /^\d+$/.test(after) ? at + Number(after) * 1000 : Date.parse(after);
  storage.setItem(clockKey + ':405', String(Math.max(at + 7200000, Number.isFinite(wait) ? wait : 0,
    Number(storage.getItem(clockKey + ':405')) || 0)));
}

export async function replayRequest(win, signal, lookup, current, run) {
  const request = async () => {
    const storage = win.localStorage;
    const now = Date.now();
    if (signal?.aborted || !current()) return null;
    const cooldown = Number(storage.getItem(clockKey + ':405'));
    const next = Number(storage.getItem(clockKey));
    if (!Number.isFinite(cooldown) || now < cooldown || (lookup && (!Number.isFinite(next) || now < next))) return null;
    const delay = interval(), skip = interval();
    let due = now + delay;
    const failed = () => storage.setItem(clockKey, String(Math.max(due,Date.now()) + skip));
    if (lookup) {
      failed();
      // Some native storage adapters silently discard writes. Never send a
      // lookup unless the failure reservation has actually been recorded.
      if (!(Number(storage.getItem(clockKey)) >= due + skip)) return null;
    }
    let res;
    // Native ticket acquisition can precede the HTTP request. Anchor the
    // same reservation again at actual send time, without a second lookup.
    const sent = () => { due = Date.now() + delay; failed(); };
    try { res = await run(sent); }
    catch (error) { if (lookup) failed(); throw error; }
    if (res.status === 405) {
      replayCooldown(win,res.headers.get('retry-after') || '');
    } else if (lookup) {
      if (res.status === 200) storage.setItem(clockKey, String(due));
      else failed();
    }
    return res;
  };
  if (win.navigator?.locks?.request) return win.navigator.locks.request(clockKey, {signal}, request);
  // Conch has one game JS realm and no Web Locks. Share the reservation
  // across account/session changes, using persistent storage across restarts.
  if (canRequestReplay(win) && !nativeBusy) {
    nativeBusy = true;
    try { return await request(); }
    finally { nativeBusy = false; }
  }
  // Browser environments without a durable shared clock can still deliver cached files.
  return null;
}
