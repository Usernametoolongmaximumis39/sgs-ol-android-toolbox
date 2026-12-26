const isSeatIndex = value => Number.isInteger(value) && value >= 0 && value <= 2;

export function seatOrderUpdates(rows, seats) {
  const ids = new Set(seats.map(seat => seat.id));
  return rows.filter(row => row && isSeatIndex(row.seat) && ids.has(row.seat) && isSeatIndex(row.showSeat));
}

export function applySeatOrder(players, updates) {
  const seats = [...players];
  const changes = seatOrderUpdates(updates, seats);
  const byId = new Map(changes.map(({ seat, showSeat }) => [seat, showSeat]));
  if (byId.size !== changes.length) return;
  const order = seats.map(seat => byId.get(seat.id) ?? seat.showSeat);
  if (new Set(order).size !== seats.length) return;
  seats.forEach((seat, index) => { seat.showSeat = order[index]; });
}
