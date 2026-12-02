/** Cycling a seeded permutation visits each slot once before reusing any slot. */
export function bracketSlotOrder(count: number, seed: number, round = 0): readonly number[] {
  if (!Number.isSafeInteger(count) || count < 1 || count > 5 || !Number.isSafeInteger(seed)
    || !Number.isSafeInteger(round) || round < 0) throw new RangeError('Invalid bracket order');
  const order = Array.from({ length: count }, (_, index) => index);
  let state = seed >>> 0;
  for (let i = count - 1; i > 0; i--) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    // Use the high bits rather than the generator's alternating low bit.
    const j = Math.floor(state / 0x100000000 * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const rotation = round % count;
  return [...order.slice(rotation), ...order.slice(0, rotation)];
}

export function bracketDiamond(first: number, second: number): readonly (readonly [number, number])[] {
  return [[0, 0], [first, 0], [-first, 0], [0, second], [0, -second]];
}
