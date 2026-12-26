/**
 * The rule of `areaLightness.ts` on the processor, for the paths that draw without a graphics card. It and
 * `@/engine/shaders/ops/areaLightness` are the same arithmetic and must change together.
 */
import { AREA_CELL_BLOCKS, AREA_LEAST_WEIGHT, AREA_LEVELS, AREA_LIGHTNESS_REACH, AREA_TEXTURE_VARIANCE, type AreaGrid } from './areaLightness';

/** Perceptual lightness (CIE L*, 0..1) of a luminance: the scale of the levels. */
function lightness(luminance: number): number {
  const f = luminance > 216 / 24389 ? Math.cbrt(luminance) : (24389 / 27 * luminance + 16) / 116;
  return Math.max(0, Math.min(1, (116 * f - 16) / 100));
}

/** What a block counts for on the level that is `distance` lighter or darker. */
function levelWeight(distance: number): number {
  const u = distance / AREA_LIGHTNESS_REACH;
  const near = Math.max(0, 1 - u * u);
  return AREA_LEAST_WEIGHT + (1 - AREA_LEAST_WEIGHT) * near * near;
}

/** Per cell: for each level the summed luminance and weight, then coverage, lightness and its square of the surroundings. */
const STRIDE = AREA_LEVELS * 2 + 3;

export interface AreaLevels { readonly grid: AreaGrid; readonly values: Float32Array }

/** Puts a picture on the levels and blurs them. `readRow` fills in a row's linear luminance and coverage (0..1), from the top. */
export function areaLevels(grid: AreaGrid, width: number, height: number, readRow: (y: number, luminance: Float32Array, coverage: Float32Array) => void): AreaLevels {
  const { block, columns, rows } = grid;
  const across = columns * AREA_CELL_BLOCKS;
  const down = rows * AREA_CELL_BLOCKS;
  const luminance = new Float32Array(width);
  const coverage = new Float32Array(width);
  const blocks = new Float64Array(across * 2);
  const cells = new Float32Array(columns * rows * STRIDE);
  // A block past the picture's edge repeats the edge, as the plain blur does.
  const range = (index: number, start: number, extent: number): readonly [number, number] => {
    const from = Math.max(0, Math.min(extent - 1, Math.floor(index * block + 0.5) - start));
    return [from, Math.max(from + 1, Math.min(extent, Math.floor((index + 1) * block + 0.5) - start))];
  };
  const columnRanges = Array.from({ length: across }, (_, column) => range(column + grid.firstColumn * AREA_CELL_BLOCKS, grid.x, width));
  for (let row = 0; row < down; row += 1) {
    const [fromY, toY] = range(row + grid.firstRow * AREA_CELL_BLOCKS, grid.y, height);
    blocks.fill(0);
    for (let y = fromY; y < toY; y += 1) {
      readRow(y, luminance, coverage);
      for (let column = 0; column < across; column += 1) {
        const [fromX, toX] = columnRanges[column]!;
        const share = 1 / ((toX - fromX) * (toY - fromY));
        for (let x = fromX; x < toX; x += 1) {
          blocks[column * 2] += luminance[x]! * coverage[x]! * share;
          blocks[column * 2 + 1] += coverage[x]! * share;
        }
      }
    }
    const cellRow = Math.floor(row / AREA_CELL_BLOCKS) * columns;
    for (let column = 0; column < across; column += 1) {
      const light = blocks[column * 2]!;
      const covered = blocks[column * 2 + 1]!;
      if (covered <= 0) continue;
      const l = lightness(light / covered);
      const at = (cellRow + Math.floor(column / AREA_CELL_BLOCKS)) * STRIDE;
      const share = 1 / (AREA_CELL_BLOCKS * AREA_CELL_BLOCKS);
      for (let level = 0; level < AREA_LEVELS; level += 1) {
        const weight = levelWeight(l - level / (AREA_LEVELS - 1)) * share;
        cells[at + level * 2] += light * weight;
        cells[at + level * 2 + 1] += covered * weight;
      }
      cells[at + STRIDE - 3] += covered * share;
      cells[at + STRIDE - 2] += covered * l * share;
      cells[at + STRIDE - 1] += covered * l * l * share;
    }
  }
  return { grid, values: blurCells(blurCells(cells, grid, 1, columns, rows), grid, columns, rows, columns) };
}

/** One way of the blur: `count` cells `step` apart in each of `lines` lines; the last three values take the surroundings' own radius. */
function blurCells(cells: Float32Array, grid: AreaGrid, step: number, count: number, lines: number): Float32Array {
  const out = new Float32Array(cells.length);
  const lineStep = step === 1 ? count : 1;
  const run = (sigma: number, from: number, to: number): void => {
    const half = Math.ceil(sigma * 3.25);
    const weights = Array.from({ length: 2 * half + 1 }, (_, i) => Math.exp(-0.5 * ((i - half) / sigma) ** 2));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    for (let line = 0; line < lines; line += 1) {
      for (let i = 0; i < count; i += 1) {
        const at = (line * lineStep + i * step) * STRIDE;
        for (let tap = -half; tap <= half; tap += 1) {
          const source = (line * lineStep + Math.max(0, Math.min(count - 1, i + tap)) * step) * STRIDE;
          const weight = weights[tap + half]! / total;
          for (let value = from; value < to; value += 1) out[at + value] += cells[source + value]! * weight;
        }
      }
    }
  };
  run(grid.sigma, 0, STRIDE - 3);
  run(grid.nearSigma, STRIDE - 3, STRIDE);
  return out;
}

/** The luminance of the area round pixel (x, y) of the picture, whose own linear luminance is `own`. */
export function areaLuminanceAt({ grid, values }: AreaLevels, x: number, y: number, own: number): number {
  const placeX = (x + 0.5 + grid.x) / grid.cell - 0.5 - grid.firstColumn;
  const placeY = (y + 0.5 + grid.y) / grid.cell - 0.5 - grid.firstRow;
  const fx = placeX - Math.floor(placeX);
  const fy = placeY - Math.floor(placeY);
  const column = (offset: number): number => Math.max(0, Math.min(grid.columns - 1, Math.floor(placeX) + offset));
  const row = (offset: number): number => Math.max(0, Math.min(grid.rows - 1, Math.floor(placeY) + offset)) * grid.columns;
  const a = (row(0) + column(0)) * STRIDE;
  const b = (row(0) + column(1)) * STRIDE;
  const c = (row(1) + column(0)) * STRIDE;
  const d = (row(1) + column(1)) * STRIDE;
  const read = (value: number): number =>
    (values[a + value]! * (1 - fx) + values[b + value]! * fx) * (1 - fy) + (values[c + value]! * (1 - fx) + values[d + value]! * fx) * fy;
  const covered = Math.max(read(STRIDE - 3), 1e-6);
  const mean = read(STRIDE - 2) / covered;
  const variance = Math.max(0, read(STRIDE - 1) / covered - mean * mean);
  const surroundings = mean + (lightness(own) - mean) * variance / (variance + AREA_TEXTURE_VARIANCE);
  const place = surroundings * (AREA_LEVELS - 1);
  const level = Math.max(0, Math.min(AREA_LEVELS - 2, Math.floor(place)));
  const between = place - level;
  const light = read(level * 2) * (1 - between) + read(level * 2 + 2) * between;
  const weight = read(level * 2 + 1) * (1 - between) + read(level * 2 + 3) * between;
  return light / Math.max(weight, 1e-7);
}
