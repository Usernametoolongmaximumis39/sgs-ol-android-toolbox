import { ResourceScope } from '../shared/core/resources.js';

function emitter() {
  const listeners = new Map();
  return {
    on(type, owner, listener) {
      if (!listeners.has(type)) listeners.set(type, new Map());
      listeners.get(type).set(owner, listener);
    },
    off(type, owner) { listeners.get(type)?.delete(owner); },
    emit(type, event) { for (const fn of [...(listeners.get(type)?.values() || [])]) fn(event); },
    count(type) { return listeners.get(type)?.size || 0; },
  };
}

// Synthetic native messages, including an ordinary opening hand and a landlord turn.
export function createPokerFixture() {
  const proxy = Object.assign(emitter(), { ConnectedSucess1: true, ConnId: 5 });
  proxy.AddEventListener = proxy.on;
  proxy.RemoveEventListener = proxy.off;
  const rows = [0, 1, 2].map(SeatID => ({ SeatID, ClientId: 12345678 + SeatID }));
  const room = { ...emitter(), TableId: 217507788, IsGameStart: true, TabbleSeatInfos: { datum: rows } };
  const scene = { SceneName: 'PokerTableGameScene', gameManager: { proxy }, rc: room };
  const game = {
    GetModeType: () => 175, GetGroupID: () => 2, SelfSeatIndex: 0,
    CurrentPlayer: { ClientId: 12345678 }, IsViewerOrReplay: () => false,
    SeatInfos: rows.map(({ SeatID, ClientId }) => ({ SeatID, ClientID: ClientId })),
  };
  const scope = new ResourceScope();
  const runtime = {
    game, scope, dispatcher: emitter(), window: globalThis, scene: () => scene,
    classes: {
      DailySignWindow: { prototype: { loginMgr: { proxy, IsOnLine: true } } },
      TableScene: { prototype: { rc: room } },
    },
    adapter: { getSelf: () => game.CurrentPlayer }, fallbackServerProxy: () => proxy,
    on(target, type, fn) {
      const owner = {};
      target.on(type, owner, fn);
      return scope.add(() => target.off(type, owner, fn));
    },
    cleanup: fn => scope.add(fn),
  };
  function packet(Id, data = {}) {
    proxy.emit(Id, { Protocol: { Id, Data: { ProtoObj: data } } });
  }
  const option = low => ({ opt_time: 15, opt_index: { high: 0, low }, opt_seat: 0 });
  function opening() {
    packet(201000, { table_id: room.TableId, base_score: 20, base_multiplier: 1 });
    packet(201021, { phase: 101 });
    packet(201006, { ...option(1), general_ids: [8000, 8001, 8002] });
    packet(201013, { notify_generals: rows.map(({ SeatID }) => ({
      seat_id: SeatID, generals: [{ id: 8000 + SeatID, skills: [1 + SeatID] }],
    })) });
    const own = Array.from({ length: 17 }, (_, i) => ({ card_id: (1 + Math.floor(i / 13)) * 10000 + (3 + i % 13) * 100 }));
    const hand = seat_id => ({ zone_type: 201, seat_id });
    for (const { SeatID } of rows) packet(201005, {
      from_zone_info: { zone_type: 101 }, to_zone_info: hand(SeatID), card_num: 17, card_ids: SeatID === 0 ? own : [],
    });
    packet(201025, { from_zone_info: hand(0), is_all: true, card_num: 17, card_ids: own });
    packet(201021, { phase: 103 });
    for (const { SeatID } of rows) {
      packet(201014, { ...option(SeatID + 2), opt_seat: SeatID, grab_times: SeatID === 0 ? 0 : 1 });
      packet(201017, { seat_id: SeatID, grab: SeatID === 0 ? 1 : 0, grab_times: 1 });
    }
    packet(201019, { identities: rows.map(({ SeatID }) => ({ seat_id: SeatID, identity_type: SeatID === 0 ? 1 : 3 })) });
    const bottom = [30300, 30400, 30500].map(card_id => ({ card_id }));
    packet(201025, { from_zone_info: { zone_type: 104 }, card_ids: bottom, is_all: true });
    packet(201005, { from_zone_info: { zone_type: 104 }, to_zone_info: hand(0), card_num: 3, card_ids: bottom });
    packet(201021, { phase: 202, cur_seat_id: 0 });
  }
  function turn(fields = {}) { packet(201001, { ...option(5), predecessor_cards: [], ...fields }); }
  return { runtime, scene, room, proxy, packet, opening, turn };
}
