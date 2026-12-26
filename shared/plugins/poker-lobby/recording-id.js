import { read } from '../../shared/safe-read.js';

// Some classic releases deliver a protobuf Long, others a decimal string.
// Never round an unsafe JS number and accidentally request another match.
export function recordingId(value) {
  if (typeof value === 'bigint' || Number.isSafeInteger(value)) value = String(value);
  if (value && [value.high, value.low].every(v => Number.isInteger(v) && v >= -2147483648 && v <= 4294967295))
    value = String((BigInt(value.high >>> 0) << 32n) | BigInt(value.low >>> 0));
  return typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) <= 0xffffffffffffffffn ? value : null;
}

export function settlementId(data) {
  const p = data?.protocol;
  return [data?.raw?.game_id, data?.raw?.gameId, p?.GameId, p?.GameID, p?.game_id,
    read(() => p.Data.ProtoObj.game_id), read(() => p.Data.ProtoObj.gameId)].map(recordingId).find(Boolean);
}

// Fallback for native MsgGameOver conversions which omit the 64-bit game ID.
// Limit the query to the player's own mode, group and settlement time.
export async function recentGameIds(ctx, match, signal, current) {
  const key = 'sys_ss_gamelabel_config', type = 'ClientGameRecordInfoRep';
  const unavailable = match.history === true ? null : [];
  const config = ctx.game.getConfigData?.(key) || await ctx.game.loadConfigData?.(key, { signal });
  if (!current() || signal.aborted) return unavailable;
  const id = Number(config?.Root?.winRate?.find(row => row.modelid === '175,2')?.id);
  const manager = ctx.native.manager('UserInfoManger', type, item => typeof item.SendClientGameRecordInfoReq === 'function');
  const proxy = ctx.game.getServerProxy(), uuid = Number(ctx.native.account().id);
  if (!Number.isSafeInteger(id) || id < 1 || !manager || !proxy?.on || !proxy.off || !uuid) return unavailable;
  return new Promise(resolve => {
    const owner = {};
    const timeout = setTimeout(() => finish(), 5000);
    const finish = (rows = unavailable) => {
      clearTimeout(timeout);
      proxy.off(type, owner, receive);
      signal.removeEventListener('abort', cancel);
      resolve(rows);
    };
    const cancel = () => finish();
    const receive = event => {
      const d = event?.Protocol;
      if (!current() || signal.aborted) return cancel();
      if (Number(d?.Uuid) !== uuid || Number(d.RecordId) !== id || Number(d.Tab) !== 0) return;
      if (match.history && !Array.isArray(d.RecordItems) && d.RecordCnt !== 0) return cancel();
      const records = Array.isArray(d.RecordItems) ? d.RecordItems : [];
      finish(records.filter(row => Number(row?.ModeInfo?.ModeId ?? row?.Labelmodel) === 175
        && Number(row?.ModeInfo?.Section ?? row?.Sectionkind) === 2
        && (match.history === true || Math.abs(Number(row.GameOverTime) * 1000 - match.finished) < 90000))
        .map(row => recordingId(row.GameId)).filter(Boolean).slice(0, match.history === true ? 1000 : 2));
    };
    signal.addEventListener('abort', cancel, { once: true });
    proxy.on(type, owner, receive);
    try {
      const modes = [{ ModeId: 175, Section: 2 }];
      if (match.history === true) manager.SendClientGameRecordInfoReq(uuid, id, modes, 1000);
      else manager.SendClientGameRecordInfoReq(uuid, id, modes);
    }
    catch { cancel(); }
  });
}
