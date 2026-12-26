import test from 'node:test';
import assert from 'node:assert/strict';
import { createPokerLobby, readPokerBeans } from '../userscript/poker-cloud/lobby.mjs';
import { pokerLobbyFixture } from './poker-cloud-lobby-fixture.mjs';

function setup(t) {
  const f = pokerLobbyFixture();
  const attempt = createPokerLobby(f.runtime, f.account);
  t.after(() => f.runtime.scope.dispose());
  return { ...f, attempt };
}
const start = [1,175,0,2];

test('原生大厅匹配、核认本人分桌、等待动画完成并仅关闭本局结果', t => {
  const f = setup(t), { attempt } = f;
  assert.equal(readPokerBeans(f.runtime), 2000);
  assert.ok(attempt.view().ready);
  assert.ok(attempt.start());
  assert.equal(attempt.view().phase, 'starting');
  assert.ok(!attempt.start());
  f.queue();
  assert.equal(attempt.view().phase, 'queued');
  const match = f.sit();
  assert.equal(attempt.view().phase, 'seated');
  assert.ok(attempt.claim(match));
  f.goods.owned -= 100;
  assert.equal(attempt.beans(), 1900);
  assert.equal(attempt.view().phase, 'playing');
  const win = f.result();
  const events = win.contentSprite._events;
  win.contentSprite._events = {};
  assert.ok(attempt.leave());
  assert.equal(attempt.view().phase, 'leaving');
  assert.deepEqual(f.native,[start]);
  win.contentSprite._events = events;
  f.windows.LastWindow = {};
  assert.equal(attempt.view().phase, 'leaving');
  assert.deepEqual(f.native,[start]);
  f.windows.LastWindow = win;
  attempt.view(); attempt.view();
  assert.deepEqual(f.native,[start,['close']]);
  const hall = f.returned();
  hall.mainUI.StartBtn.scaleX = 0;
  assert.equal(attempt.view().phase, 'leaving');
  hall.mainUI.StartBtn.scaleX = 1;
  assert.equal(attempt.view().phase, 'returned');
  assert.ok(!attempt.start());
  attempt.dispose();
  assert.equal(f.proxy.count(20504),0);
  assert.equal(f.proxy.count(20546),0);
  const next = createPokerLobby(f.runtime, f.account);
  assert.ok(next.start());
  assert.deepEqual(f.native,[start,['close'],start]);
});

test('已手动回到同一大厅不重复关闭，不接管用户的再来一局', t => {
  for (const again of [false,true]) {
    const f = setup(t);
    f.attempt.start(); f.queue(); f.attempt.claim(f.sit()); f.result(); f.returned();
    f.runtime.game.IsAgainGame = again;
    f.attempt.leave();
    assert.equal(f.attempt.view().phase,again ? 'failed':'returned');
    assert.deepEqual(f.native,[start]);
  }
});

test('点开始前复核余额、场次、原生按钮、房间、账号与阻塞窗口', t => {
  for (const invalidate of [
    f => { f.goods.owned = 100; },
    f => { f.goods.owned = Number.NaN; },
    f => { f.manager.DdzData.debtBean = -5; },
    f => { f.proxy._events = {}; },
    f => { f.proxy.IsOffline = true; },
    f => { f.proxy.ConnId++; },
    f => { f.returned(); },
    f => { f.manager.IsMatching = true; },
    f => { f.manager.Section = 1; },
    f => { f.manager.TypeID = 48; },
    f => { f.room.IsGameStart = true; },
    f => { f.room.TableId = 217500001; },
    f => { f.room.CanSendEnterPage = false; },
    f => { f.lobby.SceneName = 'DouDiZhu2023Scene'; },
    f => { f.lobby.hasReputationPunish = true; },
    f => { f.lobby.mainUI.punishTimeNum = 10; },
    f => { f.lobby.tmManager.CanStart = false; },
    f => { f.lobby.mainUI.StartBtn.enabled = false; },
    f => { f.lobby.mainUI.StartBtn.gray = true; },
    f => { f.lobby.mainUI.StartBtn.parent = null; },
    f => { f.windows.HasWindowInScene = true; },
    f => { f.windows.modalWinsOpeningList = ['ConfirmWindow']; },
    f => { f.runtime.game.CurrentPlayer.ClientId++; },
    f => { f.runtime.game.GetGroupID = () => 1; },
    f => { f.runtime.game.IsViewerOrReplay = () => true; },
  ]) {
    const f = setup(t);
    assert.ok(f.attempt.view().ready);
    invalidate(f);
    assert.ok(!f.attempt.start(), String(invalidate));
    assert.ok(!f.attempt.view().ready);
    assert.deepEqual(f.native,[]);
  }
});

test('原生信誉或将池确认拦截时不继续，随后本人点击不归于连打', t => {
  const f = setup(t);
  let confirm;
  f.lobby.mainUI.startGameCb = () => { confirm = f.lobby.onTrueMkReq.bind(f.lobby); };
  assert.equal(f.attempt.start(),false);
  assert.equal(f.attempt.view().phase,'failed');
  assert.deepEqual(f.native,[]);
  f.attempt.dispose();
  confirm(); f.queue();
  assert.equal(f.attempt.claim(f.sit()),false);
  assert.deepEqual(f.native,[start]);
});

test('取消只作用于确认的队列，等待原生按钮可用后只点一次', t => {
  const f = setup(t);
  f.attempt.start();
  f.attempt.cancel();
  f.event(20546,{model:175,opType:1,result:1},{isSend:true});
  f.event(20546,{model:48,opType:1,result:1});
  assert.equal(f.attempt.view().phase,'starting');
  f.queue();
  f.clock.opBtn.visible = false;
  f.attempt.view();
  assert.deepEqual(f.native,[start]);
  f.clock.opBtn.visible = true;
  f.attempt.view();
  f.attempt.cancel();
  assert.deepEqual(f.native,[start,[2,175]]);
  f.event(20546,{model:175,opType:2,result:1000});
  assert.equal(f.attempt.view().phase,'cancelled');
  assert.ok(!f.attempt.claim(f.sit()));
  assert.equal(f.attempt.view().phase,'cancelled');
});

test('用户手动取消、切换连接或原生已经分配时不重复取消，不跨桌接管', t => {
  const f = setup(t);
  f.attempt.start(); f.queue(); f.clock.onOpClick();
  f.attempt.cancel();
  assert.deepEqual(f.native,[start,[2,175]]);
  f.event(20546,{model:175,opType:2,result:1001});
  assert.equal(f.attempt.view().phase,'failed');
  for (const change of [
    f => f.proxy.ConnId++, f => f.runtime.game.CurrentPlayer.ClientId++, f => f.sit(),
    f => { f.room.TableId = 217500001; },
  ]) {
    const q = setup(t);
    q.attempt.start(); q.queue(); change(q); q.attempt.cancel();
    assert.equal(q.attempt.view().phase,'failed');
    assert.deepEqual(q.native,[start]);
  }
});

test('拒绝错误分桌和重放匹配事件，不重试结果不明确的调用', t => {
  const error = setup(t);
  error.manager.Kt = (...args) => { error.native.push(args); throw Error('unknown'); };
  assert.equal(error.attempt.start(),false);
  assert.equal(error.attempt.start(),false);
  assert.deepEqual(error.native,[start]);
  for (const fields of [{TableID:7788},{SeatID:1},{IsViewer:true},{GroupID:1},{RealModel:172},{Result:2}]) {
    const f = setup(t);
    f.attempt.start(); f.queue();
    assert.equal(f.attempt.claim(f.sit(fields)),false);
    assert.equal(f.attempt.view().phase,'failed');
  }
  const f = setup(t);
  f.attempt.start();
  assert.equal(f.attempt.claim(f.sit()),false);
  f.queue();
  assert.equal(f.attempt.view().phase,'failed');
});

test('结算不匹配、重连、主动停止或作用域结束均不会关闭窗口', t => {
  for (const change of [
    (f,w) => { w.gameResult.SelfResult.SeatID = 1; },
    (f,w) => { w.gameResult.TableID++; },
    f => { f.room.IsReconnected = true; },
    f => { f.attempt.cancel(); },
    f => { f.runtime.scope.dispose(); },
  ]) {
    const f = setup(t);
    f.attempt.start(); f.queue(); f.attempt.claim(f.sit()); change(f,f.result());
    f.attempt.leave(); f.attempt.view();
    assert.deepEqual(f.native,[start]);
  }
});
