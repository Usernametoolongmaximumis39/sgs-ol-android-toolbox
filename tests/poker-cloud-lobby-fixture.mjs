import { createPokerFixture } from './poker-cloud-table-fixture.mjs';

export function pokerLobbyFixture() {
  const base = createPokerFixture();
  const { runtime, scene: table, proxy, room } = base;
  const account = String(runtime.game.CurrentPlayer.ClientId);
  const stage = {};
  const native = [], windows = {
    HasWindowInScene: false,
    GetWindowData(key) { return this[key]; },
  };
  const goods = { owned: 2100, GetGoodsNumByFourID(id) { return id === 90201 ? this.owned : 0; } };
  const manager = { TypeID: 175, Section: 2, proxy, IsMatching: false, PokerDDZData: {},
    DdzData: { debtBean: 100 }, Kt(...args) { native.push(args); } };
  function hall() {
    const scene = { SceneName: 'PokerDdzScene', parent: stage, adManager: manager, isMatching: false,
      tmManager: { CanStart: true, IsSelfLeader: true },
      startGame() { this.onTrueMkReq(); },
      onTrueMkReq() { this.adManager.Kt(1,175,0,2); },
      cancelMatchBtnCallBack() { this.adManager.Kt(2,this.adManager.TypeID); },
    };
    const mainUI = scene.mainUI = { parent:scene, startGameCb: scene.startGame.bind(scene),
      onStartGameClick() { this.startGameCb(); } };
    mainUI.StartBtn = { parent: mainUI };
    return scene;
  }
  const lobby = hall(), tableId = room.TableId;
  Object.assign(room, { TableId:0, IsGameStart:false, CanSendEnterPage:true, proxy });
  runtime.window = { Laya:{ stage, Event:{ CLICK:'click' } } };
  runtime.dispatcher._events = { OPEN_WINDOW: { caller: windows } };
  proxy._events = { DbsCcMovegoodsRep:{ caller: goods } };
  const event = (Id, fields, packet) => proxy.emit(Id, { Protocol: { Id, ...fields }, ...packet });
  let current = lobby;
  runtime.scene = () => current;
  const setScene = next => { current = next; };
  const clock = { parent: stage, onOpClick() { this.opClickCallBack(); } };
  clock.opBtn = { parent: clock };
  function queue() {
    manager.IsMatching = lobby.isMatching = true;
    lobby.MatchTime = lobby.timeUI = windows.LastWindow = clock;
    clock.opClickCallBack = lobby.cancelMatchBtnCallBack.bind(lobby);
    event(20546, { model:175, opType:1, result:1 });
  }
  function sit(fields = {}) {
    room.TableId = tableId;
    room.IsGameStart = true;
    manager.IsMatching = false;
    event(20504, { Result:1, GroupID:2, RealModel:175, TableID:tableId, SeatID:0, ...fields });
    current = table;
    return { account, selfSeat:0, tableId, room, seats:room.TabbleSeatInfos.datum.map(row => ({
      id:row.SeatID, clientId:row.ClientId,
    })) };
  }
  function result() {
    room.IsGameStart = false;
    table.isNormalOver = true;
    const SelfResult = { SeatID: 0 };
    const win = windows.LastWindow = windows.ResultPokerWindow = { parent:stage,
      gameResult: { GameModel:47, ModeType:175, GoupID:2, TableID:tableId, SelfResult },
      myResultData:SelfResult, LaterClose() { native.push(['close']); }, onClickAgain() { throw Error('wrong button'); },
    };
    win.contentSprite = { _events: { click: { caller:win, method:win.LaterClose } } };
    return win;
  }
  function returned() {
    windows.LastWindow = null;
    room.TableId = 0;
    room.IsGameStart = false;
    return current = hall();
  }
  return { ...base, account, lobby, goods, stage, windows, manager, native, clock, event, queue, sit,
    result, returned, setScene };
}
