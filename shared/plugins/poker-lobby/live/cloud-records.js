import { independentSkill } from './model-skills.js';
import { read } from '../../../shared/safe-read.js';
import { matchScores } from './match-scores.js';
import { classify } from './model-moves.js';
import { settlementId, recentGameIds } from '../recording-id.js';
import { POKER_ZONE } from '../replay/remaining.js';
import { pauseCloud, retryCloud } from './cloud-retry.js';

export const CLOUD_ORIGIN = 'https://sgsol.qdbyh.cn';
export const PLUGIN_VERSION = '0.3.120';
const seats = [0, 1, 2];
const number = (v, max = 1e10) => Number.isSafeInteger(v) && v >= 0 && v <= max ? v : null;
const card = c => ({ id: c.id, rank: c.rank, suit: c.suit, ...(c.as && { as: c.as }),
  ...(c.wildSkill && { wildSkill: c.wildSkill }), ...(c.virtual && { virtual: true }) });

export async function cloudCall(ctx, token, route, args, signal, delivery = false, fresh) {
  // The gateway deduplicates a table, (game, sequence, event) and a decision
  // for the same sequence. Never retry a native game command or a QQ poll.
  // The live decision already has an outer deadline-aware backoff. Nesting
  // retries there would triple the traffic during a worker outage.
  const retry = ['begin','append','status'].includes(route) || route === 'decide' && !fresh;
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted || ctx.scope?.closed) throw Error('请求已取消');
    if (fresh && !fresh()) throw Object.assign(Error('局面已变化'),{code:'stale'});
    try { return await request(ctx,token,route,args,signal,delivery); }
    catch (e) {
      if (!retry || !e.transient || signal?.aborted || attempt >= 2) throw e;
      await pauseCloud(attempt ? 420 : 150,signal);
    }
  }
}

async function request(ctx, token, route, args, signal, delivery) {
  const login = route === 'login' || route === 'poll', upload = route === 'upload';
  if (!login && !/^[0-9a-f]{64}$/.test(token)) throw Error('请在工具箱重新配对云端服务');
  if (!login && !upload && !['status','wait','begin','append','decide','suspend','history','link'].includes(route)) throw Error('接口无效');
  if (upload && (!(args[1] instanceof Uint8Array) || !args[1].length || args[1].length > 12582912)) throw Error('录像文件无效');
  const timeout = new AbortController();
  const abort = () => timeout.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener?.('abort',abort,{once:true});
  const timer = setTimeout(abort, upload ? 35000 : route === 'append' ? 2400 : 6500);
  try {
    let response, data;
    try {
      response = await ctx.window.fetch(CLOUD_ORIGIN + '/inference/v1/' + route, {
        headers: { ...(!login && {Authorization:'Bearer ' + token}), 'Content-Type': upload ? 'application/octet-stream' : 'application/json',
          ...(upload && {'X-Ticket':args[0]}), 'X-Plugin-Version': PLUGIN_VERSION },
        body: upload ? args[1] : JSON.stringify(args), method: 'POST', signal:timeout.signal, redirect: 'error',
        credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors', cache: 'no-store',
      });
      if (response.status === 408 || response.status >= 500) throw Error('gateway');
      data = await response.json();
    } catch {
      if (signal?.aborted) throw Error('请求已取消');
      throw Object.assign(Error('云端通信中断'), {transient: !response || response.ok || response.status === 408 || response.status >= 500});
    }
    if (response.status === 426 || (!delivery && data?.updateRequired)) {
      const v = /^\d+\.\d+\.\d+$/.test(data?.minPluginVersion) ? data.minPluginVersion : '最新版本';
      throw Error('请更新三国斗地主插件至 ' + v + ' 后再使用云端推理');
    }
    if (route === 'begin' && data?.error === 'capacity') throw Object.assign(Error('云端排队中'),{queued:true});
    if (!response.ok && data?.error === 'busy' && ['decide','wait','begin','append','status'].includes(route))
      throw Object.assign(Error('云端繁忙'),{transient:true,code:'busy'});
    if (!response.ok) throw Object.assign(Error(({ login: '请重新配对云端服务', exhausted: '额度已用完，已停止建议',
      record_due: '录像待自动补交', pending_settlement: '上一局尚待核实', capacity: '暂时没有空闲名额',
      record_mismatch:'录像与本局不符', unsupported:'录像格式暂不支持', identity:'请确认已登录游戏并重新配对',
      challenge:'云端配对已过期，请重新配对',owner:'请使用绑定当前用户码的 QQ 确认',
      context: '本次牌桌数据无效' })[data?.error] || '云端暂不可用'),{code:data?.error});
    return data;
  } finally { clearTimeout(timer); signal?.removeEventListener?.('abort',abort); }
}

export function openCloudTable(ctx, match, origin, channel, send, current, metrics, notify, delivery, live = false, waiting, scheme) {
  const self = match.selfSeat, members = seats.map(i => String(match.seats.find(p => p.id === i)?.clientId));
  if (!seats.includes(self) || members[self] !== String(match.account) || !current()) return;
  const table = { ...(scheme && { scheme }), channel, self, first: null, mode: 175, section: 2, tableId: match.tableId, members };
  if (live) table.live = true;
  const opened = number(read(() => origin.coinOwnCnt));
  const ddzScore = number(read(() => origin.adManager.PokerDDZData.total_score), 0xffffffff);
  const scores = matchScores(ctx, match);
  const generals = [null,null,null], counts = [17,17,17];
  let id, seq = 0, pending = 0, failed = false, done = false, offered, hero, hand, bottom, lord;
  let previous, passes = 0, bids = 0, grabs = 0, revealed = false, ownTurn = false, started = false;
  let beforeSkill;
  let bidSeat, turnSeat, rate = 1, surrendered = false, swapped = 0, manualSwap = false;
  let effect, failure, deferredTurn, earlySeat, bombRate, playSkill, expected;
  const skip = new Set();
  const order = [0,1,2];
  const nextSeat = seat => order.indexOf((order[seat]+1)%3);
  const valid = () => current() && !ctx.scope.closed;
  // Only store broadcasts that cannot be represented by a normal play.
  // after is the number of preceding play frames, including passes.
  let capture = false, emitted = 0, omitted = 0, budget = 14500;
  const observations = [], attempts = [];
  function observe(d, reason) {
    if (!live) return report();
    const visible = !d.hidden && Array.isArray(d.cards) ? d.cards : [];
    const row = {after:emitted, seat:d.seat, reason, count:number(d.count,36),
      type:number(d.cardType,9999), score:number(d.score,1000000),
      ids:visible.slice(0,36).map(c => number(c.id,999999)).filter(Boolean)};
    const size = JSON.stringify(row).length + 1;
    if (!seats.includes(row.seat) || size > budget || observations.length >= 100) omitted = Math.min(65535,omitted+1);
    else { observations.push(row); budget -= size; }
    if (seats.includes(d.seat) && number(d.count,36) !== null && counts[d.seat] >= d.count)
      counts[d.seat] -= d.count;
    turnSeat = previous = playSkill = bombRate = undefined;
    passes = 0;
    report();
  }
  let partial = false, lastView, trustee = false, trusteeTurn = false;
  // Keep the original, immutable event at the head until it is acknowledged.
  // A decision timeout must not cancel or skip an outstanding event. Bound a
  // single outage below the gateway's five-minute idle lease.
  const admittedAt = Date.now();
  let confirmedAt = admittedAt;
  async function write(name,args) {
    if (!live) return send(name,args);
    const startedAt = Date.now();
    const until = Math.min(confirmedAt + 300000, admittedAt + 7200000);
    const reserve = name === 'append' ? 10000 : 23000;
    const remaining = until - startedAt - reserve;
    if (remaining <= 0) throw Error('本局同步超时');
    const result = await retryCloud(() => send(name,args),
      () => valid() && Date.now() + reserve < until,ctx.scope.signal,remaining,
      () => waiting?.('云端连接中断，正在补传本局记录'));
    if (name === 'append' || name === 'begin') confirmedAt = startedAt;
    return result;
  }
  function report(e) {
    if (failed) return;
    // A missing broadcast is evidence for the reviewer. Do not invalidate
    // the native prompt or advance its sequence while a decision is in flight.
    if (live && !e && !done) { partial = true; return; }
    failed = true;
    const stage = !offered ? '开局' : !started ? '选将发牌' : !revealed ? '叫抢及底牌' : '出牌';
    failure = e?.message?.startsWith('请') ? e.message : e?.transient ? '云端多次通信失败，请手动继续本局'
      : live ? (e?.code ? e.message : '云端未能确认本局，请手动继续本局')
      : '云端' + stage + '记录未同步，请手动继续本局';
    if (valid()) notify(failure);
  }
  let chain = Promise.resolve().then(async () => {
    if (!valid()) return;
    let r;
    while (valid()) {
      try { r = await write('begin',[table]); break; }
      catch(e) {
        if (!e.queued) throw e;
        while (valid() && !done) {
          const {position} = await write('wait',[true]);
          if (!position) break;
          if (waiting) waiting('本局正在等待云端名额，排在第 ' + position + ' 位');
          else notify('云端排队第 ' + position + ' 位，本局请先手动操作');
          await pauseCloud(3000,ctx.scope.signal);
        }
        if (!valid() || done) {
          if (valid()) await send('wait',[false]);
          return;
        }
      }
    }
    if (!valid()) return;
    if (!r?.id || r.seq !== 0) throw Error('无法恢复未完成的局面');
    id = r.id;
    capture = live && r.capture === 1;
    if (capture && Number.isInteger(r.window) && r.window > 0) windowSize = Math.min(12,r.window);
  }).catch(report);
  // Keep immutable wire snapshots in this table only. Do not persist hands
  // or carry another account's journal across a reload. An acknowledged
  // suffix covers a short cursor rollback without replaying game commands.
  const journal = new Map();
  let windowSize = 0;
  async function drain(index) {
    if (!valid() || failed || !id || seq >= index) return;
    let rewound = false;
    while (seq < index && valid() && !failed) {
      const first = seq + 1, frames = [];
      let bytes = 2;
      for (let i=first; i<=pending && frames.length<(windowSize || 1); i++) {
        const raw = journal.get(i);
        if (!raw) throw Error('缺少本局同步记录');
        if (frames.length && bytes + raw.length + 1 > 48000) break;
        bytes += raw.length + 1;
        frames.push(JSON.parse(raw));
      }
      const r = await write('append',[id,first,windowSize ? frames : frames[0]]);
      if (windowSize && r?.missing && !rewound && Number.isSafeInteger(r.seq) &&
          r.seq >= 0 && r.seq < seq && journal.has(r.seq+1)) {
        seq = r.seq;
        rewound = true;
        continue;
      }
      if (r?.seq !== first + frames.length - 1) throw Error('序号不符');
      seq = r.seq;
      for (const n of journal.keys()) {
        if (n > seq - (windowSize ? 32 : 0)) break;
        journal.delete(n);
      }
    }
  }
  function push(e) {
    if (partial) { e.partial = true; partial = false; }
    const index = ++pending;
    if (index > 4095) return report(Error('本局同步记录过多'));
    journal.set(index,JSON.stringify(e));
    chain = chain.then(() => drain(index)).catch(report);
  }
  function ready() {
    if (started || !hero || !hand || !offered) return;
    started = true;
    push({ kind:'choice', hero });
    push({ kind:'deal', hand });
  }
  function flushEffect() {
    if (!effect) return;
    const { seat, skill, transfers, rate:effectRate, order:newOrder, target } = effect;
    effect = null;
    if (target != null) skip.add(target);
    push({kind:'skillAsk',seat,skill,targets:target == null ? [] : [target],options:[]});
    push({kind:'skillResult',seat,skill,used:true,transfers,
      ...(target != null && {target}),
      ...(effectRate && {rate:effectRate}), ...(newOrder && {order:newOrder})});
  }
  function skill(seat, id, targets) {
    if (!revealed && started && id === 37 && seats.includes(seat)) {
      earlySeat = seat;
      reveal();
      return;
    }
    if (!revealed || !seats.includes(seat) || !(generals[seat] === 7999 + id || id === 100 && lord === seat)) return;
    if (seat === self && independentSkill(id)) beforeSkill = undefined;
    if (id === 5) { playSkill = seat; return; }
    if (id === 43 && live) {
      expected = seat;
      previous = null;
      passes = 0;
    }
    // A skill can replace the current self prompt before a card is played.
    if (turnSeat === self && seat === self && [7,37,38].includes(id)) {
      turnSeat = undefined;
      ownTurn = false;
    }
    if (turnSeat !== undefined) return;
    if (effect?.seat === seat && effect.skill === id) return;
    flushEffect();
    effect = { seat, skill:id, transfers:[] };
    if (id === 12 && targets?.length === 1 && seats.includes(targets[0]) && targets[0] !== seat)
      effect.target = targets[0];
  }
  function movement(d) {
    const { HAND, DECK, PLAYED, BOTTOM } = POKER_ZONE;
    const from = d.from?.zone === HAND ? d.from.seat : null;
    const to = d.to?.zone === HAND ? d.to.seat : null;
    const count = d.realCount ?? d.count;
    // Native initial deals arrive as 201005, often without a source zone.
    if (!started && to === self && (!d.from?.zone || d.from.zone === DECK) &&
        !d.skill && count === 17 && d.cards.length === 17) {
      hand = d.cards.map(card);
      ready();
      return;
    }
    if (d.from?.zone === BOTTOM && to !== null && count === 3 && d.cards.length === 3) {
      if (lord != null && to !== lord) return report();
      bottom = d.cards.map(card);
      reveal();
      return;
    }
    // Played cards are accounted for by 201004, never twice by 201005.
    if (!revealed || from === to || d.to?.zone === PLAYED || !count) return;
    if (d.skill && effect?.skill !== d.skill) {
      const seat = d.skill === 100 ? lord : generals.indexOf(7999 + d.skill);
      skill(seat,d.skill);
    }
    if (!effect || d.skill && effect.skill !== d.skill) return report();
    const visible = d.cards.filter(c => c.id && !c.virtual).map(card);
    if ((from === self || to === self) && visible.length !== count) return report();
    const cards = visible.length === count ? visible : [];
    effect.transfers.push({from,to,count,cards});
    if (from !== null) counts[from] -= count;
    if (to !== null) counts[to] += count;
  }
  function reveal() {
    if (revealed || !started || lord == null || bottom?.length !== 3 || generals.some(v => !v)) return;
    if (bids < 3 && (earlySeat !== lord || generals[lord] !== 8036)) return;
    revealed = true;
    expected = lord;
    counts[lord] += 3;
    rate = Math.max(1,grabs);
    push({ kind:'reveal', landlord:lord, bottom, generals:[...generals], baseRate:rate,
      ...(bids < 3 && {earlySkill:37}) });
  }
  function bidTurn(seat, grab) {
    if (bidSeat === seat) return;
    ready();
    if (!started) return report();
    // A first refusal may have no 201017 broadcast. Only the next player's
    // fresh non-grab prompt proves it. Keep it distinct for SIP comparison.
    if (bidSeat !== undefined) {
      if (bids || grab !== false || seat !== (bidSeat+1)%3) return report();
      push({kind:'bid',seat:bidSeat,call:false,implicit:true});
      bids++;
    }
    bidSeat = seat;
    push({ kind:'bidTurn', seat });
  }
  function turn(seat, input) {
    const view = live && seat === self && input ? {
      seat: input.seat, landlord: input.landlord, heroes: input.heroes,
      hand: input.hand.map(c => ({...card(c), ...(c.yiji && {yiji:true})})),
      previous: input.previous && {type:input.previous.type,rank:input.previous.rank,
        score:input.previous.score,size:input.previous.cards?.length ?? input.previous.size},
      previousSeat: input.previousSeat, next: input.next, skillUses: input.skillUses,
      remaining: input.remaining, visibleRanks: input.visibleRanks,
      history: input.history?.slice(-96).map(({seat,type,rank,size,ranks}) => ({seat,type,rank,size,ranks})),
    } : null;
    const key = view && JSON.stringify([view,input.counts,input.allowedSkills,input.rate,input.canPass,input.requiredCardId]);
    if (turnSeat === seat && (!view || key === lastView && pending === lastViewIndex)) return;
    reveal();
    if (!revealed && !live || seat === self && !input) return report();
    if (!revealed) partial = true;
    flushEffect();
    for (let i=0; i<2 && expected !== seat && previous && skip.delete(expected); i++) {
      if (++passes === 2) previous = null;
      expected = nextSeat(expected);
    }
    deferredTurn = undefined;
    turnSeat = seat;
    ownTurn = seat === self;
    push({ kind:'turn', seat, counts:input?.counts || [...counts], rate:input?.rate || rate,
      ...(view && {view}),
      ...(ownTurn && { handIds:input.hand.map(c => c.id), allowedSkills:input.allowedSkills, canPass:input.canPass,
        ...(input.requiredCardId && {requiredCardId:input.requiredCardId}) }) });
    lastView = key;
    lastViewIndex = pending;
  }
  let lastViewIndex, closing;
  async function resolveGame(data) {
    if (data.game) return data.game;
    // The converted result and the raw settlement may arrive in either
    // order. Prefer the exact native ID to a history search. A history
    // lookup is not a replay-link request and must identify a unique game.
    for (let attempt = 0; attempt < (live ? 3 : 1) && valid(); attempt++) {
      if (live) await pauseCloud(attempt ? 1800 : 300,ctx.scope.signal);
      if (data.game || data.conflict || !valid()) return data.game;
      let ids;
      try { ids = await recentGameIds(ctx,data,ctx.scope.signal,valid); }
      catch { continue; }
      if (data.game || data.conflict) return data.game;
      if (ids.length === 1) return ids[0];
      if (ids.length > 1) break;
    }
  }
  async function finish(data, before) {
    const p = data.player, v = metrics();
    let game = await resolveGame(data);
    if (data.conflict) throw Error('本局结算不一致');
    if (game && id && valid()) delivery?.save(id,game,p.result,p.beans);
    await before;
    if (!id || !valid()) return;
    if (data.conflict) throw Error('本局结算不一致');
    game = data.game || game;
    if (!game) { await send('suspend',[id]); return report(); }
    const expectedBalance = opened === null ? null : opened + Math.min(0,p.beans);
    let balance = number(read(() => origin.coinOwnCnt));
    // The native wallet update may follow settlement. Never synthesize it.
    for (const ms of [80,160,320]) {
      if (!capture || expectedBalance === null || balance === expectedBalance || !valid()) break;
      await pauseCloud(ms,ctx.scope.signal);
      if (data.conflict) throw Error('本局结算不一致');
      if (!valid()) return;
      balance = number(read(() => origin.coinOwnCnt));
    }
    const stats = { opened, ddzScore, balance:opened !== null && balance === opened + Math.min(0,p.beans) ? balance : null,
      ...(scores && { scores:scores.values, shown:scores.shown }), plays:v.plays, total:v.total,
      concealedPasses:v.concealedPasses, recoveries:v.recoveries, manual:manualSwap,
      ...(!manualSwap && started && {swapCards:swapped}) };
    if (capture) {
      if (observations.length || omitted) stats.observations = {rows:observations,omitted};
      if (started && attempts.length === swapped) stats.swapAudit = {attempts};
    }
    const reason = failed ? 'interrupted' : surrendered ? 'surrender' : !live && !revealed ? 'interrupted' : 'normal';
    const end = {kind:'end',game,result:p.result,award:p.beans,reason,stats,...(partial && {partial:true})};
    delivery?.save(id,game,p.result,p.beans,stats,{seq:seq+1,end});
    let accepted = false;
    try {
      const tail = seq;
      const close = () => write('append',[id,tail+1,end]);
      let reply;
      try { reply = await close(); }
      catch (e) {
        // The terminal frame travels alone. A cursor rollback immediately
        // before settlement has no subsequent turn to trigger repair.
        if (!windowSize || e.code !== 'gap') throw e;
        const {current} = await write('status',[]);
        if (current?.id !== id || !Number.isSafeInteger(current.seq) ||
            current.seq < 0 || current.seq >= tail || !journal.has(current.seq+1)) throw e;
        seq = current.seq;
        await drain(tail);
        if (!valid() || seq !== tail) throw e;
        reply = await close();
      }
      if (reply?.seq !== tail+1) throw Error('结算序号不符');
      accepted = reason !== 'interrupted';
    }
    catch (e) {
      if (live || !valid() || reason === 'interrupted' || e.code !== 'context') throw e;
      await send('append',[id,seq+1,{...end,reason:'interrupted'}]);
    }
    delivery?.settled(id);
    return accepted;
  }
  function event(type, d, input) {
    if (!valid()) return;
    if (type === 'end' && d.settled) {
      const p = d.player;
      if (p?.seat !== self || ![0,1].includes(p.result)) return;
      const game = settlementId(d.settlement);
      closing ??= {finished:Date.now(),player:{seat:self,result:p.result}};
      if (closing.player.result !== p.result || game && closing.game && game !== closing.game ||
          Number.isSafeInteger(p.beans) && closing.player.beans != null && closing.player.beans !== p.beans) {
        closing.conflict = true;
        notify('本局结算不一致，已停止建议');
        return;
      }
      if (game) closing.game = game;
      if (done || !Number.isSafeInteger(p.beans)) return;
      closing.player.beans = p.beans;
      if (live && effect) flushEffect();
      done = true;
      chain = finish(closing,chain).catch(() => {
        if (closing.conflict) delivery?.discard?.(id);
        else delivery?.failed();
        if (valid()) notify('结算待核实，将自动重试');
      });
      return;
    }
    if (failed || done || closing) return;
    if (type === 'trustee' && d.seat === self && d.changed != null && !d.pending) {
      trustee = d.enabled === true;
      if (trustee && (ownTurn || deferredTurn === self)) trusteeTurn = true;
    }
    else if (type === 'move') movement(d);
    else if (type === 'skill-used') skill(d.seat,d.skill,d.targets);
    else if (type === 'multiplier' && revealed) {
      if (d.reason === 2 && effect?.skill === 37 && !effect.rate && d.rate === Math.min(32,rate*2))
        effect.rate = rate = d.rate;
      if ([6,7].includes(d.reason) && [2,4].some(k=>d.rate===Math.min(32,rate*k))) bombRate = d.rate;
    }
    else if (type === 'seat-order' && revealed && d.skill === 38) {
      skill(d.seat,38);
      if (effect?.skill !== 38 || effect.seat !== d.seat) return report();
      const next = [...order];
      for (const row of d.updates) next[row.seat] = row.showSeat;
      if (next.length !== 3 || !seats.every(i=>next.includes(i))) return report();
      order.splice(0,3,...next);
      effect.order = seats.map(i=>order.indexOf(i));
    }
    else if (type === 'general-options') {
      const offers = d.candidates.map(c => c.id);
      if (offered) {
        const changed = offers.map((v,i) => v !== offered[i] ? i : -1).filter(i => i !== -1);
        if (!changed.length) return;
        if (changed.length !== 1 || !d.replacement) return report();
        const slot = changed[0];
        if (attempts.length < 3 && offers.length === 3 && new Set(offers).size === 3 && !offers.includes(offered[slot]) &&
            [...offers,offered[slot]].every(x => Number.isInteger(x) && x >= 8000 && x <= 8048))
          attempts.push({slot,from:offered[slot],options:[...offers],result:'confirmed'});
        manualSwap = true;
        swapped++;
        push({kind:'choice',swap:changed[0]});
      }
      offered = offers;
      push({kind:'menu',offers,limit:3,available:seats.filter(i => d.candidates[i]?.canSwap !== false),
        timeLeftMs:Math.max(0,Math.min(300000,Math.round((d.seconds || 0)*1000)))});
    } else if (type === 'general') {
      generals[d.seat] = d.general;
      if (d.seat === self) hero = d.general;
      ready(); reveal();
    } else if (type === 'hand' && !hand && d.cards.length === 17) { hand = d.cards.map(card); ready(); }
    else if (type === 'bid-turn') bidTurn(d.seat,d.grab);
    else if (type === 'bid') {
      bidTurn(d.seat);
      push({kind:'bid',seat:d.seat,call:d.bid});
      bids++; if (d.bid) grabs++;
      bidSeat = undefined;
      reveal();
    } else if (type === 'landlord') { lord = d.seat; reveal(); }
    else if (type === 'bottom') { bottom = d.cards.map(card); reveal(); }
    else if (type === 'turn') {
      // Release may be confirmed before the game broadcasts a play for a
      // trustee-owned prompt. A later pilot state cannot claim that action.
      trusteeTurn = d.seat === self && trustee;
      // Opponents can use a skill and receive a second prompt before they
      // actually play. Only commit their turn when the broadcast arrives.
      // An independent skill can consume this prompt. Keep the original
      // view for a manual play, but commit only the post-skill view to decide.
      beforeSkill = undefined;
      if (live && d.seat === self && input && !trustee && independentSkill(input.skill) && metrics().taking) {
        beforeSkill = input;
        deferredTurn = self;
      } else if (d.seat === self && input) turn(self,input);
      else deferredTurn = d.seat;
    }
    else if (type === 'played') {
      if (d.seat === self && beforeSkill) turn(self,beforeSkill);
      beforeSkill = undefined;
      const byTrustee = trusteeTurn || trustee;
      trusteeTurn = false;
      if (live) { ownTurn = false; deferredTurn = undefined; }
      if (d.hidden) return observe(d,'hidden');
      if (!Array.isArray(d.cards) || d.cards.length !== d.count) return observe(d,'incomplete');
      if (deferredTurn != null && deferredTurn !== d.seat) return report();
      turn(d.seat,input);
      if (failed) return;
      const faces = d.cards.map(card);
      let move = classify(faces,previous);
      // A stale trick cannot erase a native pass or a complete new lead.
      // Strict review still checks the reconstructed trick independently.
      if (live && !move && !d.count && d.cardType === 0 && d.score === 0)
        move = {type:0,rank:0,score:0,cards:[]};
      if (live && !move && d.count && previous) move = classify(faces);
      if (!move || move.type !== d.cardType || move.score !== d.score) {
        return observe(d,'classification');
      }
      if (move.type >= 9000) rate = bombRate ?? Math.min(32,rate*2);
      bombRate = undefined;
      if (playSkill === d.seat && move.type) move.skill = 5;
      playSkill = undefined;
      const source = d.seat !== self ? 'manual' : byTrustee ? 'trustee' : metrics().taking ? 'auto' : 'manual';
      push({kind:'play',seat:d.seat,move,source,rate});
      emitted++;
      counts[d.seat] -= d.cards.filter(c => !c.virtual).length;
      expected = move.skill === 5 ? d.seat : nextSeat(d.seat);
      if (move.type) { previous = move.skill === 5 ? null : move; passes = 0; }
      else if (++passes === 2) previous = null;
      ownTurn = false; turnSeat = undefined;
    } else if (type === 'surrender' && d.accepted) surrendered = true;
    else if (type === 'sync') {
      // A native snapshot is a boundary, never evidence of missing plays.
      // Preserve the event stream and let the next genuine prompt carry its
      // own complete view; do not reuse a trick or selection across the gap.
      if (live) {
        beforeSkill = undefined;
        trustee = trusteeTurn = false;
        turnSeat = deferredTurn = previous = effect = expected = playSkill = bombRate = lastView = undefined;
        passes = 0;
        ownTurn = false;
        skip.clear();
        if (seats.includes(d.landlord)) lord = d.landlord;
        if (Number.isSafeInteger(d.rate) && d.rate > 0) rate = d.rate;
        for (const seat of seats) if (Number.isSafeInteger(d.counts?.[seat])) counts[seat] = d.counts[seat];
      }
      report();
    }
  }
  return {
    event, flush:() => chain,
    checkpoint: () => valid() && !failed && !done && id && seq === pending ? {id,seq} : null,
    async decide(signal,input,budget = 0,onRetry) {
      const until = Date.now() + budget;
      if (!failed && !done && (live || deferredTurn === self) && input) {
        beforeSkill = undefined;
        turn(self,input);
      }
      const index = pending;
      await chain;
      if (failed) throw Error(failure);
      // All retries refer to one immutable question. A newer event must
      // invalidate even a successful reply to the previous sequence.
      const fresh = () => valid() && !failed && !done && !signal.aborted && ownTurn && seq === index && pending === index;
      const stale = () => Object.assign(Error('局面已变化'),{code:'stale'});
      if (!fresh()) throw stale();
      const ask = () => send('decide',[id,index],signal,fresh);
      try {
        const action = budget ? await retryCloud(ask,fresh,signal,until-Date.now(),onRetry) : await ask();
        if (!fresh()) throw stale();
        return action;
      } catch (e) {
        if (!fresh()) throw stale();
        throw e;
      }
    },
  };
}
