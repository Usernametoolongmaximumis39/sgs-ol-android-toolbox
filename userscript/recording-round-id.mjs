import { gameId } from '@toolbox/src/plugins/appearances/history.js';

// The remake can deliver its 64-bit game ID in the recording initialization packet,
// separately from the settlement. Only correlate packets inside the same observed round.
export function withRemakeRoundId(observe) {
  return (project, consume, gap, options) => {
    let account, inRound = false, initId = null, conflict = false;
    function reset(open = false) { inRound = open; initId = null; conflict = false; }
    return observe({ ...project,
      GsCStartGameRep: () => ({}),
      decodeGameRecordInitInfo: p => ({ id: gameId(p?.Protocol?.Data?.ProtoObj?.gameId) }),
    }, (type, data, who) => {
      if (who.id !== account) { reset(); account = who.id; }
      if (type === 'GsCStartGameRep') { reset(true); return; }
      if (type === 'decodeGameRecordInitInfo') {
        if (inRound && data.id) {
          if (initId && initId !== data.id) conflict = true;
          initId = data.id;
        }
        return;
      }
      if (type === 'ClientSitdownRep' && data.result === 1) reset(!data.viewer);
      if (['ClientEnterpageRep', 'ClientLeavetableRep', 'ClientLoginRep', 'MsgReconnectGame'].includes(type)) reset();
      if (type === 'MsgGameOver') {
        const mismatch = initId && data.gameId && initId !== data.gameId;
        data = { ...data, gameId: mismatch || conflict ? null : data.gameId ?? initId };
        reset();
      }
      consume(type, data, who);
    }, reason => { reset(); gap?.(reason); }, options);
  };
}
