import { dilateSquare } from './criticCoverageKernel';

/**
 * Divides an attached cast shadow out of the surface it darkens, so the texture under it survives a removal.
 * A cast shadow is a multiplicative shade over intact texture: the expected surface comes from the ring around the
 * hole, the shade is the low-frequency ratio of observed to expected, and each shadow pixel is lifted by its inverse.
 */

const ANCHOR_RADIUS_PX = 22;
const MIN_ANCHORS = 32;
const SHADE_SIGMA_PX = 2;
const MIN_MEAN_SHADE = 0.25;
const MAX_MEAN_SHADE = 0.95;
const MAX_CHANNEL_SHADE_SPREAD = 0.08;
const MIN_RING_HIGH_PASS = 2;
const MIN_HIGH_PASS_KEPT = 0.5;
/** Anchor reach plus the Gaussian radius, around the shadow's bounding box. */
const WINDOW_PAD_PX = ANCHOR_RADIUS_PX + 8;

export type ShadowLiftResult =
  | { readonly rgba: Uint8Array; readonly lifted: number }
  | { readonly refused: string };

/**
 * Restates `relaxScalar` from scripts/catalogue/cohortGhostSuppression.ts (the catalogue's Laplace relaxation): alternate
 * Gauss-Seidel sweeps over the unknown pixels until no value moves by the stop step.
 */
function relaxScalar(values: Float32Array, unknown: Uint32Array, width: number, height: number, sweeps = 36): void {
  const lastRow = width * (height - 1);
  for (let sweep = 0; sweep < sweeps; sweep++) {
    const step = sweep % 2 ? -1 : 1;
    let change = 0;
    for (let j = step > 0 ? 0 : unknown.length - 1; j >= 0 && j < unknown.length; j += step) {
      const i = unknown[j]!;
      const x = i % width;
      let sum = 0, count = 0;
      if (x) { sum += values[i - 1]!; count++; }
      if (x + 1 < width) { sum += values[i + 1]!; count++; }
      if (i >= width) { sum += values[i - width]!; count++; }
      if (i < lastRow) { sum += values[i + width]!; count++; }
      const next = sum / count;
      change = Math.max(change, Math.abs(next - values[i]!));
      values[i] = next;
    }
    if (change < 0.05) break;
  }
}

/**
 * One shadow pixel channel lifted by the catalogue's inverse composite with a black shadow colour, as in
 * scripts/catalogue/cohortGhostSuppression.ts "const inv = 1 / Math.max(0.25, 1 - aSh)": a = min(0.75, 1 - shade),
 * then v / max(0.25, 1 - a). A shade above 1 is no shadow, so a never goes below 0.
 */
export function liftShadedChannel(value: number, shade: number): number {
  const a = Math.min(0.75, Math.max(0, 1 - shade));
  const inv = 1 / Math.max(0.25, 1 - a);
  return Math.round(Math.max(0, Math.min(255, value * inv)));
}

/** Gaussian average of `values` over the pixels `support` marks, written only where `target` is set. */
function maskedGaussian(values: Float32Array, support: Uint8Array, target: Uint8Array, width: number, height: number): Float32Array {
  const radius = Math.ceil(3 * SHADE_SIGMA_PX);
  const kernel = Array.from({ length: 2 * radius + 1 }, (_, k) => Math.exp(-((k - radius) ** 2) / (2 * SHADE_SIGMA_PX ** 2)));
  const pixels = width * height;
  const rowSum = new Float32Array(pixels), rowWeight = new Float32Array(pixels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0, weight = 0;
      for (let k = -radius; k <= radius; k++) {
        const xx = x + k;
        if (xx < 0 || xx >= width) continue;
        const j = y * width + xx;
        if (!support[j]) continue;
        sum += kernel[k + radius]! * values[j]!;
        weight += kernel[k + radius]!;
      }
      rowSum[y * width + x] = sum;
      rowWeight[y * width + x] = weight;
    }
  }
  const out = new Float32Array(pixels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!target[i]) continue;
      let sum = 0, weight = 0;
      for (let k = -radius; k <= radius; k++) {
        const yy = y + k;
        if (yy < 0 || yy >= height) continue;
        sum += kernel[k + radius]! * rowSum[yy * width + x]!;
        weight += kernel[k + radius]! * rowWeight[yy * width + x]!;
      }
      out[i] = weight > 0 ? sum / weight : values[i]!;
    }
  }
  return out;
}

/** Mean absolute high-pass luma (value minus its Gaussian over the same pixels) across the marked pixels. */
function highPassEnergy(luma: Float32Array, marked: Uint8Array, width: number, height: number): number {
  const low = maskedGaussian(luma, marked, marked, width, height);
  let sum = 0, count = 0;
  for (let i = 0; i < marked.length; i++) {
    if (!marked[i]) continue;
    sum += Math.abs(luma[i]! - low[i]!);
    count++;
  }
  return count ? sum / count : 0;
}

/**
 * The shaded part of the detected shadow plane. The plane is dark pixels grown by 2 px, so its far edge is unshaded
 * surface; a Gaussian shade taken across that edge would brighten it. A plane pixel is shaded when its 3x3 luma ratio
 * (over plane pixels only) sits below the midpoint between 1 and the plane's median ratio.
 */
function shadedCore(rgba: Uint8Array, expected: readonly Float32Array[], plane: Uint8Array, width: number, height: number): Uint8Array {
  const pixels = width * height;
  const ratio = new Float32Array(pixels);
  const ratios: number[] = [];
  for (let i = 0; i < pixels; i++) {
    if (!plane[i]) continue;
    const observed = 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!;
    const surface = 0.299 * expected[0]![i]! + 0.587 * expected[1]![i]! + 0.114 * expected[2]![i]!;
    ratio[i] = surface > 0 ? observed / surface : 1;
    ratios.push(ratio[i]!);
  }
  ratios.sort((a, b) => a - b);
  const cut = (1 + ratios[Math.floor((ratios.length - 1) / 2)]!) / 2;
  const core = new Uint8Array(pixels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!plane[i]) continue;
      let sum = 0, count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= width || yy >= height || !plane[yy * width + xx]) continue;
          sum += ratio[yy * width + xx]!;
          count++;
        }
      }
      if (sum / count < cut) core[i] = 1;
    }
  }
  return core;
}

function lumaPlane(rgba: Uint8Array, pixels: number): Float32Array {
  const luma = new Float32Array(pixels);
  for (let i = 0; i < pixels; i++) luma[i] = 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!;
  return luma;
}

/**
 * Lifts the attached cast shadow beside a removal hole. `shadow` and `hole` are nonzero-means-set planes. Returns a
 * new RGBA buffer with only shadow pixels changed, or a refusal when the band does not read as a plain shade over
 * the surrounding texture; a refusal means the caller keeps its current path.
 */
export function liftAttachedShadow(rgba: Uint8Array, width: number, height: number, shadow: Uint8Array, hole: Uint8Array): ShadowLiftResult {
  const pixels = width * height;
  if (rgba.length !== pixels * 4 || shadow.length !== pixels || hole.length !== pixels) return { refused: 'dimensions' };
  // Work in the shadow's neighbourhood only, so a large crop does not pay for full-frame Gaussians.
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let i = 0; i < pixels; i++) {
    if (!shadow[i] || hole[i]) continue;
    const x = i % width, y = (i - x) / width;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if (x1 < 0) return { refused: 'no-shadow' };
  x0 = Math.max(0, x0 - WINDOW_PAD_PX); y0 = Math.max(0, y0 - WINDOW_PAD_PX);
  x1 = Math.min(width - 1, x1 + WINDOW_PAD_PX); y1 = Math.min(height - 1, y1 + WINDOW_PAD_PX);
  if (x0 === 0 && y0 === 0 && x1 === width - 1 && y1 === height - 1) return liftInWindow(rgba, width, height, shadow, hole);
  const ww = x1 - x0 + 1, wh = y1 - y0 + 1;
  const subRgba = new Uint8Array(ww * wh * 4), subShadow = new Uint8Array(ww * wh), subHole = new Uint8Array(ww * wh);
  for (let y = 0; y < wh; y++) {
    const from = (y0 + y) * width + x0;
    subRgba.set(rgba.subarray(from * 4, (from + ww) * 4), y * ww * 4);
    subShadow.set(shadow.subarray(from, from + ww), y * ww);
    subHole.set(hole.subarray(from, from + ww), y * ww);
  }
  const lifted = liftInWindow(subRgba, ww, wh, subShadow, subHole);
  if ('refused' in lifted) return lifted;
  const out = rgba.slice();
  for (let y = 0; y < wh; y++) out.set(lifted.rgba.subarray(y * ww * 4, (y + 1) * ww * 4), ((y0 + y) * width + x0) * 4);
  return { rgba: out, lifted: lifted.lifted };
}

function liftInWindow(rgba: Uint8Array, width: number, height: number, shadow: Uint8Array, hole: Uint8Array): ShadowLiftResult {
  const pixels = width * height;
  const plane = Uint8Array.from(shadow, (value, i) => (value && !hole[i] ? 1 : 0));
  const planeCount = plane.reduce((sum, value) => sum + value, 0);
  if (planeCount === 0) return { refused: 'no-shadow' };
  const holeSet = Uint8Array.from(hole, value => (value ? 1 : 0));
  const near = dilateSquare(holeSet, width, height, ANCHOR_RADIUS_PX);
  // Dark texture stays an anchor: dropping it would bias the expected surface upward.
  const anchor = new Uint8Array(pixels);
  let anchors = 0;
  for (let i = 0; i < pixels; i++) {
    if (near[i] && !holeSet[i] && !plane[i] && rgba[i * 4 + 3]! >= 240) { anchor[i] = 1; anchors++; }
  }
  if (anchors < MIN_ANCHORS) return { refused: 'anchors' };
  const unknownList: number[] = [];
  for (let i = 0; i < pixels; i++) if (plane[i] || holeSet[i]) unknownList.push(i);
  const unknown = Uint32Array.from(unknownList);

  const expectedFields: Float32Array[] = [];
  for (let c = 0; c < 3; c++) {
    const expected = new Float32Array(pixels);
    let anchorSum = 0;
    for (let i = 0; i < pixels; i++) if (anchor[i]) anchorSum += rgba[i * 4 + c]!;
    const anchorMean = anchorSum / anchors;
    for (let i = 0; i < pixels; i++) expected[i] = anchor[i] ? rgba[i * 4 + c]! : anchorMean;
    relaxScalar(expected, unknown, width, height);
    expectedFields.push(expected);
  }
  const shadowSet = shadedCore(rgba, expectedFields, plane, width, height);
  const shadowCount = shadowSet.reduce((sum, value) => sum + value, 0);
  if (shadowCount === 0) return { refused: 'no-shade' };

  const shades: Float32Array[] = [];
  const meanShade: number[] = [];
  for (let c = 0; c < 3; c++) {
    const expected = expectedFields[c]!;
    const observed = new Float32Array(pixels);
    for (let i = 0; i < pixels; i++) observed[i] = rgba[i * 4 + c]!;
    // Both fields are averaged over shadow pixels only, so the shade stays low-frequency and the texture stays in v.
    const smoothObserved = maskedGaussian(observed, shadowSet, shadowSet, width, height);
    const smoothExpected = maskedGaussian(expected, shadowSet, shadowSet, width, height);
    const shade = new Float32Array(pixels);
    let sum = 0;
    for (let i = 0; i < pixels; i++) {
      if (!shadowSet[i]) continue;
      shade[i] = smoothExpected[i]! > 0 ? smoothObserved[i]! / smoothExpected[i]! : 1;
      sum += shade[i]!;
    }
    shades.push(shade);
    meanShade.push(sum / shadowCount);
  }
  const mean = (meanShade[0]! + meanShade[1]! + meanShade[2]!) / 3;
  if (mean < MIN_MEAN_SHADE || mean > MAX_MEAN_SHADE) return { refused: 'mean-shade' };
  if (Math.max(...meanShade) - Math.min(...meanShade) > MAX_CHANNEL_SHADE_SPREAD) return { refused: 'chroma' };

  const out = rgba.slice();
  for (let i = 0; i < pixels; i++) {
    if (!shadowSet[i]) continue;
    for (let c = 0; c < 3; c++) out[i * 4 + c] = liftShadedChannel(rgba[i * 4 + c]!, shades[c]![i]!);
  }
  // A flat painted stripe divides out to a flat band; a shadow over texture keeps the ring's texture.
  const ringEnergy = highPassEnergy(lumaPlane(rgba, pixels), anchor, width, height);
  const liftedEnergy = highPassEnergy(lumaPlane(out, pixels), shadowSet, width, height);
  if (ringEnergy >= MIN_RING_HIGH_PASS && liftedEnergy < MIN_HIGH_PASS_KEPT * ringEnergy) return { refused: 'texture' };
  // Plane pixels outside the shaded core are surface as bright as expected; they keep their native values.
  return { rgba: out, lifted: planeCount };
}
