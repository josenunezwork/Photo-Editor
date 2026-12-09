/**
 * Background departure E of a removal draft: over the patches the removal touched, the mean of
 * (1 - the highest cosine similarity to any untouched-background patch of the photo before the edit), on early
 * patch tokens of a frozen image model (DINOv2 ViT-S/14, output of its first block). High E means the fill does not
 * look like anything already in the surrounding background. Pure: no I/O, no model; embedNativeRunner.ts makes the
 * tokens and backgroundDepartureEval.ts runs it on a draft-choice bank.
 *
 * Ported from the offline q1 study's features.py (crop_box, inside_grid, the E line of scores). Choices made in the
 * port: Python's round() is half-to-even, so pythonRound() reproduces it; similarities are summed in float64 from
 * float32 tokens (the study used a float32 matmul, a difference of about 1e-7).
 */
import type { PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';

export const BACKGROUND_DEPARTURE_FACTOR = 2.5;
export const BACKGROUND_DEPARTURE_MIN_SIDE = 224;
/** Patch grid of a 518 x 518 input at patch size 14. */
export const BACKGROUND_DEPARTURE_GRID = 37;
/** Transformer blocks run before the tokens are read: 1 is the output of the first block. */
export const BACKGROUND_DEPARTURE_BLOCK = 1;

export interface DepartureCrop { readonly x: number; readonly y: number; readonly side: number }

/** Python 3 round(): nearest integer, halves to even. */
export function pythonRound(value: number): number {
  const floor = Math.floor(value), rest = value - floor;
  if (rest < 0.5) return floor;
  if (rest > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

/**
 * The square crop E reads: centred on the matte's roi, side = factor x the roi's larger side (at least `minSide`),
 * clamped to the photo's shorter side and shifted to lie inside the photo. The same crop serves the before image and
 * every draft of a case.
 */
export function departureCrop(width: number, height: number, roi: PixelRect,
  factor = BACKGROUND_DEPARTURE_FACTOR, minSide = BACKGROUND_DEPARTURE_MIN_SIDE): DepartureCrop {
  if (!(width > 0 && height > 0 && roi.width > 0 && roi.height > 0)) throw new RangeError('Empty photo or roi.');
  const want = Math.max(factor * Math.max(roi.width, roi.height), minSide);
  const side = pythonRound(Math.min(want, width, height));
  const x = pythonRound(roi.x + roi.width / 2 - side / 2), y = pythonRound(roi.y + roi.height / 2 - side / 2);
  return { x: Math.min(Math.max(x, 0), width - side), y: Math.min(Math.max(y, 0), height - side), side };
}

/**
 * Which patches of the crop's grid the removal touched: patch (i, j) covers crop pixels
 * [j*side/grid, (j+1)*side/grid) x [i*side/grid, (i+1)*side/grid) and is inside when any matte pixel with alpha > 0
 * falls in it. Matte pixels outside the crop never count. Returns grid*grid flags, row-major.
 */
export function insidePatches(matte: Readonly<{ roi: PixelRect; alpha: Uint8Array }>, crop: DepartureCrop,
  grid = BACKGROUND_DEPARTURE_GRID): Uint8Array {
  const { roi, alpha } = matte;
  if (alpha.length !== roi.width * roi.height) throw new RangeError('Matte alpha does not match its roi.');
  const inside = new Uint8Array(grid * grid);
  for (let row = 0; row < roi.height; row++) {
    const py = roi.y + row - crop.y;
    if (py < 0 || py >= crop.side) continue;
    const i = Math.floor(py * grid / crop.side);
    for (let col = 0; col < roi.width; col++) {
      if (alpha[row * roi.width + col] === 0) continue;
      const px = roi.x + col - crop.x;
      if (px < 0 || px >= crop.side) continue;
      inside[i * grid + Math.floor(px * grid / crop.side)] = 1;
    }
  }
  return inside;
}

/** The crop's RGB bytes (alpha dropped), side*side*3, row-major. */
export function cropRgb(raster: Raster, crop: DepartureCrop): Uint8Array {
  const { side } = crop;
  if (crop.x < 0 || crop.y < 0 || crop.x + side > raster.width || crop.y + side > raster.height) throw new RangeError('Crop leaves the raster.');
  const out = new Uint8Array(side * side * 3);
  for (let row = 0; row < side; row++) {
    let source = ((crop.y + row) * raster.width + crop.x) * 4, target = row * side * 3;
    for (let col = 0; col < side; col++, source += 4, target += 3) {
      out[target] = raster.data[source]; out[target + 1] = raster.data[source + 1]; out[target + 2] = raster.data[source + 2];
    }
  }
  return out;
}

/**
 * E for one draft. `before` and `draft` are L2-normalised token grids (patches x dim, row-major), `inside` the flags
 * from insidePatches. The background keys are the before tokens of the patches not inside. Null when there is no
 * inside patch or no background patch (the study scored such a case NaN).
 */
export function backgroundDeparture(before: Float32Array, draft: Float32Array, inside: Uint8Array, dim: number): number | null {
  const patches = inside.length;
  if (dim <= 0 || before.length !== patches * dim || draft.length !== patches * dim) throw new RangeError('Token grids do not match the patch flags.');
  const keys: number[] = [];
  for (let p = 0; p < patches; p++) if (!inside[p]) keys.push(p);
  if (keys.length === 0 || keys.length === patches) return null;
  let total = 0, count = 0;
  for (let p = 0; p < patches; p++) {
    if (!inside[p]) continue;
    const at = p * dim;
    let best = -Infinity;
    for (const key of keys) {
      const kt = key * dim;
      let dot = 0;
      for (let d = 0; d < dim; d++) dot += draft[at + d] * before[kt + d];
      if (dot > best) best = dot;
    }
    total += 1 - best; count++;
  }
  return total / count;
}

/** AUROC of `score` (high = bad) against `bad`, ties counted half. NaN when either class is empty. */
export function auroc(scores: readonly number[], bad: readonly boolean[]): number {
  const order = scores.map((value, index) => ({ value, bad: bad[index] })).sort((a, b) => a.value - b.value);
  let rankSum = 0, positives = 0;
  for (let start = 0; start < order.length;) {
    let end = start;
    while (end < order.length && order[end].value === order[start].value) end++;
    const midRank = (start + 1 + end) / 2;
    for (let k = start; k < end; k++) if (order[k].bad) { rankSum += midRank; positives++; }
    start = end;
  }
  const negatives = order.length - positives;
  if (positives === 0 || negatives === 0) return Number.NaN;
  return (rankSum - positives * (positives + 1) / 2) / (positives * negatives);
}

/**
 * Recall of `score >= t` on bad items at the lowest observed threshold t whose share of good items with score >= t is
 * at most `fpr` (the study's rule, with its 1e-12 slack so a rate given as a fraction such as 29/70 matches exactly).
 */
export function recallAtFpr(scores: readonly number[], bad: readonly boolean[], fpr: number):
  Readonly<{ recall: number; fpr: number; threshold: number }> {
  const good = scores.filter((_, i) => !bad[i]), worse = scores.filter((_, i) => bad[i]);
  if (good.length === 0 || worse.length === 0) return { recall: Number.NaN, fpr: Number.NaN, threshold: Number.NaN };
  const candidates = [...new Set(scores)].sort((a, b) => a - b);
  candidates.push(Infinity);
  const share = (values: readonly number[], t: number) => values.filter(value => value >= t).length / values.length;
  const threshold = candidates.find(t => share(good, t) <= fpr + 1e-12) ?? Infinity;
  return { recall: share(worse, threshold), fpr: share(good, threshold), threshold };
}
