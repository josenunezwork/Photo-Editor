/**
 * Fine-detail retention between a reference raster and a candidate, measured on a fixed 16-pixel tile grid.
 * The detail band is encoded-sRGB luma minus its 5-tap binomial blur; a tile is measured when it holds at least 64
 * reference-visible pixels, at least a quarter of them changed RGB, and the reference carries texture there. Browser and worker share this measurement.
 */
export const GENERAL_IMAGE_DETAIL_TILE = 16;
/** A measured tile whose candidate detail energy falls below this fraction of the reference counts as lost detail. */
export const GENERAL_IMAGE_DETAIL_LOSS_RATIO = 0.6;
const MIN_CHANGED_FRACTION = 0.25;
/** Edge or mostly transparent tiles with fewer measurable pixels than a quarter tile are not measured. */
const MIN_TILE_PIXELS = 64;
const MIN_TEXTURE_ENERGY = (4 / 255) ** 2;

export interface GeneralImageDetailTiles {
  readonly tile: number;
  readonly gridWidth: number;
  readonly gridHeight: number;
  /** 1 where the tile is measured. */
  readonly measured: Uint8Array;
  /** Candidate / reference detail energy per tile (1 for unmeasured tiles). */
  readonly ratio: Float64Array;
  /** Normalized correlation of candidate and reference detail per tile (0 for unmeasured tiles). */
  readonly correlation: Float64Array;
  readonly referenceEnergy: Float64Array;
  readonly candidateEnergy: Float64Array;
}
export interface GeneralImageDetailRetention {
  readonly tilesMeasured: number;
  /** Σ min(candidate, reference) / Σ reference detail energy over measured tiles, as a whole percent. */
  readonly retainedPercent: number;
  readonly lossTiles: number;
}

const luma = (bytes: Uint8Array, offset: number) => (0.2126 * bytes[offset]! + 0.7152 * bytes[offset + 1]! + 0.0722 * bytes[offset + 2]!) / 255;

/** Separable [1 4 6 4 1]/16 blur with clamped edges. */
export function binomialBlur(values: Float64Array, width: number, height: number): Float64Array {
  const across = new Float64Array(values.length), output = new Float64Array(values.length);
  const at = (limit: number, value: number) => value < 0 ? 0 : value >= limit ? limit - 1 : value;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) across[row + x] = (values[row + at(width, x - 2)]! + 4 * values[row + at(width, x - 1)]! + 6 * values[row + x]! + 4 * values[row + at(width, x + 1)]! + values[row + at(width, x + 2)]!) / 16;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) output[y * width + x] = (across[at(height, y - 2) * width + x]! + 4 * across[at(height, y - 1) * width + x]! + 6 * across[y * width + x]! + 4 * across[at(height, y + 1) * width + x]! + across[at(height, y + 2) * width + x]!) / 16;
  return output;
}

function createRollingRowBlur(bytes: Uint8Array, width: number, height: number) {
  const rawSlots = Array.from({ length: 5 }, () => new Float64Array(width));
  const horizSlots = Array.from({ length: 5 }, () => new Float64Array(width));
  const loadedRow = new Int32Array(5).fill(-1);
  const clampX = (value: number) => value < 0 ? 0 : value >= width ? width - 1 : value;
  const interiorEnd = width - 2;

  const ensureRow = (y: number): number => {
    const clamped = y < 0 ? 0 : y >= height ? height - 1 : y;
    const slot = clamped % 5;
    if (loadedRow[slot] === clamped) return slot;
    const raw = rawSlots[slot]!;
    const horiz = horizSlots[slot]!;
    const rowOffset = clamped * width * 4;
    for (let x = 0, o = rowOffset; x < width; x += 1, o += 4) {
      raw[x] = luma(bytes, o);
    }
    const prefixEnd = Math.min(width, 2);
    for (let x = 0; x < prefixEnd; x += 1) {
      horiz[x] = (raw[clampX(x - 2)]! + 4 * raw[clampX(x - 1)]! + 6 * raw[x]! + 4 * raw[clampX(x + 1)]! + raw[clampX(x + 2)]!) / 16;
    }
    for (let x = 2; x < interiorEnd; x += 1) {
      horiz[x] = (raw[x - 2]! + 4 * raw[x - 1]! + 6 * raw[x]! + 4 * raw[x + 1]! + raw[x + 2]!) / 16;
    }
    for (let x = Math.max(2, interiorEnd); x < width; x += 1) {
      horiz[x] = (raw[clampX(x - 2)]! + 4 * raw[clampX(x - 1)]! + 6 * raw[x]! + 4 * raw[clampX(x + 1)]! + raw[clampX(x + 2)]!) / 16;
    }
    loadedRow[slot] = clamped;
    return slot;
  };

  return { rawSlots, horizSlots, ensureRow };
}

/** Per-tile detail statistics; reference pixels with zero alpha neither count nor contribute energy. */
export function measureGeneralImageDetailTiles(reference: Uint8Array, candidate: Uint8Array, width: number, height: number): GeneralImageDetailTiles {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || reference.length !== width * height * 4 || candidate.length !== reference.length) throw new Error('Detail retention dimensions are invalid.');
  const tile = GENERAL_IMAGE_DETAIL_TILE, gridWidth = Math.ceil(width / tile), gridHeight = Math.ceil(height / tile), cells = gridWidth * gridHeight;
  const refBlur = createRollingRowBlur(reference, width, height);
  const candBlur = createRollingRowBlur(candidate, width, height);
  const referenceEnergy = new Float64Array(cells), candidateEnergy = new Float64Array(cells), shared = new Float64Array(cells), counted = new Float64Array(cells), changed = new Float64Array(cells);
  for (let y = 0; y < height; y++) {
    const rs0 = refBlur.ensureRow(y - 2), rs1 = refBlur.ensureRow(y - 1), rs2 = refBlur.ensureRow(y), rs3 = refBlur.ensureRow(y + 1), rs4 = refBlur.ensureRow(y + 2);
    const cs0 = candBlur.ensureRow(y - 2), cs1 = candBlur.ensureRow(y - 1), cs2 = candBlur.ensureRow(y), cs3 = candBlur.ensureRow(y + 1), cs4 = candBlur.ensureRow(y + 2);
    const rRaw = refBlur.rawSlots[rs2]!, r0 = refBlur.horizSlots[rs0]!, r1 = refBlur.horizSlots[rs1]!, r2 = refBlur.horizSlots[rs2]!, r3 = refBlur.horizSlots[rs3]!, r4 = refBlur.horizSlots[rs4]!;
    const cRaw = candBlur.rawSlots[cs2]!, c0 = candBlur.horizSlots[cs0]!, c1 = candBlur.horizSlots[cs1]!, c2 = candBlur.horizSlots[cs2]!, c3 = candBlur.horizSlots[cs3]!, c4 = candBlur.horizSlots[cs4]!;
    const cellRow = Math.floor(y / tile) * gridWidth;
    const rowByteOffset = y * width * 4;
    for (let x = 0, offset = rowByteOffset; x < width; x++, offset += 4) {
      if (reference[offset + 3] === 0) continue;
      const cell = cellRow + (x >>> 4);
      const r = rRaw[x]! - (r0[x]! + 4 * r1[x]! + 6 * r2[x]! + 4 * r3[x]! + r4[x]!) / 16;
      const c = cRaw[x]! - (c0[x]! + 4 * c1[x]! + 6 * c2[x]! + 4 * c3[x]! + c4[x]!) / 16;
      counted[cell]++;
      if (reference[offset] !== candidate[offset] || reference[offset + 1] !== candidate[offset + 1] || reference[offset + 2] !== candidate[offset + 2]) changed[cell]++;
      referenceEnergy[cell] += r * r; candidateEnergy[cell] += c * c; shared[cell] += r * c;
    }
  }
  const measured = new Uint8Array(cells), ratio = new Float64Array(cells).fill(1), correlation = new Float64Array(cells);
  for (let cell = 0; cell < cells; cell++) {
    if (counted[cell]! < MIN_TILE_PIXELS || changed[cell]! < MIN_CHANGED_FRACTION * counted[cell]! || referenceEnergy[cell]! <= MIN_TEXTURE_ENERGY * counted[cell]!) continue;
    measured[cell] = 1;
    ratio[cell] = candidateEnergy[cell]! / referenceEnergy[cell]!;
    correlation[cell] = shared[cell]! / Math.sqrt(referenceEnergy[cell]! * Math.max(candidateEnergy[cell]!, 1e-12));
  }
  return { tile, gridWidth, gridHeight, measured, ratio, correlation, referenceEnergy, candidateEnergy };
}

export function summarizeGeneralImageDetailTiles(tiles: GeneralImageDetailTiles): GeneralImageDetailRetention {
  let tilesMeasured = 0, lossTiles = 0, reference = 0, retained = 0;
  for (let cell = 0; cell < tiles.measured.length; cell++) {
    if (!tiles.measured[cell]) continue;
    tilesMeasured++;
    if (tiles.ratio[cell]! < GENERAL_IMAGE_DETAIL_LOSS_RATIO) lossTiles++;
    reference += tiles.referenceEnergy[cell]!; retained += Math.min(tiles.referenceEnergy[cell]!, tiles.candidateEnergy[cell]!);
  }
  return Object.freeze({ tilesMeasured, retainedPercent: tilesMeasured === 0 ? 100 : Math.round(100 * retained / reference), lossTiles });
}

export function measureGeneralImageDetailRetention(reference: Uint8Array, candidate: Uint8Array, width: number, height: number): GeneralImageDetailRetention {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || reference.length !== width * height * 4 || candidate.length !== reference.length) throw new Error('Detail retention dimensions are invalid.');
  const tile = GENERAL_IMAGE_DETAIL_TILE, gridWidth = Math.ceil(width / tile), gridHeight = Math.ceil(height / tile), cells = gridWidth * gridHeight;
  const counted = new Int32Array(cells), changed = new Int32Array(cells);
  for (let y = 0; y < height; y++) {
    const cellRow = (y >>> 4) * gridWidth;
    const rowByteOffset = y * width * 4;
    for (let x = 0, offset = rowByteOffset; x < width; x++, offset += 4) {
      if (reference[offset + 3] === 0) continue;
      const cell = cellRow + (x >>> 4);
      counted[cell]++;
      if (reference[offset] !== candidate[offset] || reference[offset + 1] !== candidate[offset + 1] || reference[offset + 2] !== candidate[offset + 2]) changed[cell]++;
    }
  }
  const activeTile = new Uint8Array(cells);
  const activeGridRow = new Uint8Array(gridHeight);
  let anyActive = false;
  for (let gy = 0; gy < gridHeight; gy++) {
    for (let gx = 0; gx < gridWidth; gx++) {
      const cell = gy * gridWidth + gx;
      if (counted[cell]! >= MIN_TILE_PIXELS && changed[cell]! >= MIN_CHANGED_FRACTION * counted[cell]!) {
        activeTile[cell] = 1;
        activeGridRow[gy] = 1;
        anyActive = true;
      }
    }
  }
  if (!anyActive) return Object.freeze({ tilesMeasured: 0, retainedPercent: 100, lossTiles: 0 });

  const refBlur = createRollingRowBlur(reference, width, height);
  const candBlur = createRollingRowBlur(candidate, width, height);
  const referenceEnergy = new Float64Array(cells), candidateEnergy = new Float64Array(cells);
  for (let gy = 0; gy < gridHeight; gy++) {
    if (!activeGridRow[gy]) continue;
    const yStart = gy * tile, yEnd = Math.min(height, yStart + tile);
    for (let y = yStart; y < yEnd; y++) {
      const rs0 = refBlur.ensureRow(y - 2), rs1 = refBlur.ensureRow(y - 1), rs2 = refBlur.ensureRow(y), rs3 = refBlur.ensureRow(y + 1), rs4 = refBlur.ensureRow(y + 2);
      const cs0 = candBlur.ensureRow(y - 2), cs1 = candBlur.ensureRow(y - 1), cs2 = candBlur.ensureRow(y), cs3 = candBlur.ensureRow(y + 1), cs4 = candBlur.ensureRow(y + 2);
      const rRaw = refBlur.rawSlots[rs2]!, r0 = refBlur.horizSlots[rs0]!, r1 = refBlur.horizSlots[rs1]!, r2 = refBlur.horizSlots[rs2]!, r3 = refBlur.horizSlots[rs3]!, r4 = refBlur.horizSlots[rs4]!;
      const cRaw = candBlur.rawSlots[cs2]!, c0 = candBlur.horizSlots[cs0]!, c1 = candBlur.horizSlots[cs1]!, c2 = candBlur.horizSlots[cs2]!, c3 = candBlur.horizSlots[cs3]!, c4 = candBlur.horizSlots[cs4]!;
      const cellRow = gy * gridWidth;
      const rowByteOffset = y * width * 4;
      for (let gx = 0; gx < gridWidth; gx++) {
        const cell = cellRow + gx;
        if (!activeTile[cell]) continue;
        const xStart = gx * tile, xEnd = Math.min(width, xStart + tile);
        for (let x = xStart, offset = rowByteOffset + xStart * 4; x < xEnd; x++, offset += 4) {
          if (reference[offset + 3] === 0) continue;
          const r = rRaw[x]! - (r0[x]! + 4 * r1[x]! + 6 * r2[x]! + 4 * r3[x]! + r4[x]!) / 16;
          const c = cRaw[x]! - (c0[x]! + 4 * c1[x]! + 6 * c2[x]! + 4 * c3[x]! + c4[x]!) / 16;
          referenceEnergy[cell] += r * r;
          candidateEnergy[cell] += c * c;
        }
      }
    }
  }

  let tilesMeasured = 0, lossTiles = 0, totalRef = 0, totalRetained = 0;
  for (let cell = 0; cell < cells; cell++) {
    if (!activeTile[cell] || referenceEnergy[cell]! <= MIN_TEXTURE_ENERGY * counted[cell]!) continue;
    tilesMeasured++;
    if (candidateEnergy[cell]! / referenceEnergy[cell]! < GENERAL_IMAGE_DETAIL_LOSS_RATIO) lossTiles++;
    totalRef += referenceEnergy[cell]!;
    totalRetained += Math.min(referenceEnergy[cell]!, candidateEnergy[cell]!);
  }
  return Object.freeze({ tilesMeasured, retainedPercent: tilesMeasured === 0 ? 100 : Math.round(100 * totalRetained / totalRef), lossTiles });
}
