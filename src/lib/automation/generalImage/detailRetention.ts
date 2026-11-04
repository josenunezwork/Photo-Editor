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

function detailBand(bytes: Uint8Array, width: number, height: number): Float64Array {
  const values = new Float64Array(width * height);
  for (let index = 0; index < values.length; index++) values[index] = luma(bytes, index * 4);
  const low = binomialBlur(values, width, height);
  for (let index = 0; index < values.length; index++) values[index] = values[index]! - low[index]!;
  return values;
}

/** Per-tile detail statistics; reference pixels with zero alpha neither count nor contribute energy. */
export function measureGeneralImageDetailTiles(reference: Uint8Array, candidate: Uint8Array, width: number, height: number): GeneralImageDetailTiles {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || reference.length !== width * height * 4 || candidate.length !== reference.length) throw new Error('Detail retention dimensions are invalid.');
  const tile = GENERAL_IMAGE_DETAIL_TILE, gridWidth = Math.ceil(width / tile), gridHeight = Math.ceil(height / tile), cells = gridWidth * gridHeight;
  const referenceBand = detailBand(reference, width, height), candidateBand = detailBand(candidate, width, height);
  const referenceEnergy = new Float64Array(cells), candidateEnergy = new Float64Array(cells), shared = new Float64Array(cells), counted = new Float64Array(cells), changed = new Float64Array(cells);
  for (let y = 0; y < height; y++) {
    const cellRow = Math.floor(y / tile) * gridWidth;
    for (let x = 0; x < width; x++) {
      const index = y * width + x, offset = index * 4;
      if (reference[offset + 3] === 0) continue;
      const cell = cellRow + Math.floor(x / tile), r = referenceBand[index]!, c = candidateBand[index]!;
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
  return summarizeGeneralImageDetailTiles(measureGeneralImageDetailTiles(reference, candidate, width, height));
}
