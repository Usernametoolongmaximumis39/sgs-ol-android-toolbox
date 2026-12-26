// Read once, after the native matching view has been populated and before
// the table replaces it. The client pools and clears the seat objects.
export function matchScores(ctx,match){
  try{
    const {room,seats,tableId,account,selfSeat}=match
    if(!room||!tableId||room.TableId!==tableId||room.IsReconnected||seats.length!==3||
        new Set(seats.map(s=>s.clientId)).size!==3||new Set(seats.map(s=>s.id)).size!==3||
        !seats.some(s=>s.id===selfSeat&&String(s.clientId)===account))return
    const scene=ctx.game.getScene(),view=scene?.matchSucView
    if(scene?.rc!==room||scene.destroyed)return
    const values=[null,null,null]
    let shown=0
    for(const {id,clientId} of seats){
      if(![0,1,2].includes(id)||!Number.isSafeInteger(clientId)||clientId<=0)return
      const row=room.GetTableSeatInfoByUserId?.(String(clientId))??room.TabbleSeatInfos?.datum?.find(r=>r?.SeatID===id)
      const slot=view?.seatList?.[id],info=slot?.waitInfo
      const valid=r=>r&&!r.IsViewer&&r.SeatID===id&&Number(r.ClientId)===clientId
      if(!valid(row)||info&&!valid(info))continue
      const points=info?.Score??row.Score
      if(!Number.isInteger(points)||points<0||points>0x7fffffff||row.Score!=null&&points!==row.Score)continue
      if(info&&view.visible&&!view.destroyed&&slot.visible!==false&&slot.txt?.visible!==false){
        const text=String(slot.txt?.innerHTML||slot.txt?.text||'').replace(/<[^>]*>|\s/g,'')
        const m=/^积分[：:](\d+)$/.exec(text)
        if(m&&Number(m[1])!==points)continue
        if(m)shown|=1<<id
      }
      values[id]=points
    }
    return {values,shown}
  }catch{ /* A missing UI or an older client must never block takeover. */ }
}
