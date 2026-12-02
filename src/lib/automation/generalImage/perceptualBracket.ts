export type BracketParameters = readonly number[];

export interface BracketRaster {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface BracketTile<P extends BracketParameters> {
  readonly slot: number;
  readonly parameters: P;
  readonly raster: BracketRaster;
}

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

export function midpointBracket(selected: BracketParameters, interval: BracketParameters): readonly BracketParameters[] {
  if (selected.length !== interval.length || selected.length === 0
    || selected.some(value => !Number.isFinite(value)) || interval.some(value => !Number.isFinite(value))) {
    throw new RangeError('Invalid bracket interval');
  }
  return [
    selected.map((value, i) => value - interval[i]! / 2),
    [...selected],
    selected.map((value, i) => value + interval[i]! / 2),
  ];
}

const sameBytes = (left: Uint8Array, right: Uint8Array): boolean => left.every((value, index) => value === right[index]);

interface BracketRim { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

function validateRaster(raster: BracketRaster, width: number, height: number): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || width * height > 512 * 512 || raster.width !== width || raster.height !== height
    || raster.data.length !== width * height * 4) throw new RangeError('Invalid bracket raster');
}

/** Renders a bounded, straight-alpha, row-major RGBA sheet. Slot zero is the reference. */
export function renderPerceptualBracket<P extends BracketParameters>(input: Readonly<{
  reference: BracketRaster;
  points: readonly P[];
  render: (parameters: P) => BracketRaster;
  seed: number;
  round?: number;
  rim?: BracketRim;
}>): Readonly<{ sheet: BracketRaster; tiles: readonly BracketTile<P>[] }> {
  const { reference, rim, render } = input;
  const { width, height } = reference;
  validateRaster(reference, width, height);
  const dimensions = input.points[0]?.length ?? 0;
  if (input.points.length < 1 || input.points.length > 5 || dimensions < 1
    || input.points.some(point => point.length !== dimensions || point.some(value => !Number.isFinite(value)))) {
    throw new RangeError('Invalid bracket points');
  }
  if (rim && (![rim.x, rim.y, rim.width, rim.height].every(Number.isSafeInteger)
    || rim.x < 0 || rim.y < 0 || rim.width < 1 || rim.height < 1
    || rim.x + rim.width > width || rim.y + rim.height > height || rim.width * 4 > 512 || rim.height * 4 > 512)) {
    throw new RangeError('Invalid bracket rim');
  }
  const unique: Array<Omit<BracketTile<P>, 'slot'>> = [];
  for (const point of input.points) {
    if (unique.some(tile => point.every((value, i) => value === tile.parameters[i]))) continue;
    const raster = render(point);
    validateRaster(raster, width, height);
    if (unique.some(tile => sameBytes(tile.raster.data, raster.data))) continue;
    unique.push({ parameters: Object.freeze([...point]) as unknown as P, raster: { width, height, data: raster.data.slice() } });
  }
  const order = bracketSlotOrder(unique.length, input.seed, input.round);
  const tiles = order.map((index, position) => ({ ...unique[index]!, slot: position + 1 }));
  const cellWidth = Math.max(width, (rim?.width ?? 0) * 4);
  const cellHeight = height + (rim?.height ?? 0) * 4;
  const sheetWidth = 3 * cellWidth, sheetHeight = 2 * cellHeight;
  const data = new Uint8Array(sheetWidth * sheetHeight * 4);
  for (const { slot, raster } of [{ slot: 0, raster: reference }, ...tiles]) {
    const left = slot % 3 * cellWidth, top = Math.floor(slot / 3) * cellHeight;
    for (let y = 0; y < height; y++) {
      const from = y * width * 4;
      data.set(raster.data.subarray(from, from + width * 4), ((top + y) * sheetWidth + left) * 4);
    }
    if (!rim) continue;
    for (let y = 0; y < rim.height * 4; y++) {
      for (let x = 0; x < rim.width * 4; x++) {
        const from = ((rim.y + (y >> 2)) * width + rim.x + (x >> 2)) * 4;
        data.set(raster.data.subarray(from, from + 4), ((top + height + y) * sheetWidth + left + x) * 4);
      }
    }
  }
  return { sheet: { width: sheetWidth, height: sheetHeight, data }, tiles };
}

export function resolveBracketPick<P extends BracketParameters>(
  bracket: Readonly<{ tiles: readonly BracketTile<P>[] }>,
  slot: number,
): P | null {
  return bracket.tiles.find(tile => tile.slot === slot)?.parameters ?? null;
}
