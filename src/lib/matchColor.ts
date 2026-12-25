import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { CubeLut3D } from '@/lib/pixelOps/lutCube';
import { DOCUMENT_LUT_MAX_SIZE } from '@/model/LutAsset';

/**
 * Match Color — statistical colour transfer (Reinhard, Ashikhmin, Gooch & Shirley,
 * "Color Transfer between Images", IEEE CG&A 2001).
 *
 * Re-grades a target image so its colour "feel" matches a reference image, by
 * matching the per-channel mean and standard deviation in the **lαβ** space — a
 * decorrelated, roughly perceptual colour space (Ruderman et al.) where the three
 * axes can be shifted/scaled independently without cross-channel artifacts.
 *
 * Pipeline: RGB → LMS (cone response) → log → lαβ → match (x−μ_src)·(σ_ref/σ_src)
 * + μ_ref per channel → back to RGB. Pure, deterministic, no GPU.
 *
 * It is worked out from two small samples and kept as a 3D table, so the photo's own pixels never change.
 */

export interface ColorImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface Stats {
  mean: [number, number, number];
  std: [number, number, number];
}

const EPS = 1e-4;
const SQRT3 = Math.sqrt(3);
const SQRT6 = Math.sqrt(6);
const SQRT2 = Math.sqrt(2);

/**
 * Alpha-weighted mean and std of each lαβ channel. Transparent texels carry arbitrary RGB (straight alpha), so weighting
 * by alpha keeps invisible pixels from polluting the statistics. Falls back to equal weights if the image is fully transparent.
 */
export function labStats(data: Uint8ClampedArray, width: number, height: number): Stats {
  const n = width * height;
  const lab = new Float64Array(n * 3);
  let wsum = 0;
  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    const R = data[o]! / 255;
    const G = data[o + 1]! / 255;
    const B = data[o + 2]! / 255;
    const lL = Math.log10(0.3811 * R + 0.5783 * G + 0.0402 * B + EPS);
    const lM = Math.log10(0.1967 * R + 0.7244 * G + 0.0782 * B + EPS);
    const lS = Math.log10(0.0241 * R + 0.1288 * G + 0.8444 * B + EPS);
    lab[i * 3] = (lL + lM + lS) / SQRT3;
    lab[i * 3 + 1] = (lL + lM - 2 * lS) / SQRT6;
    lab[i * 3 + 2] = (lL - lM) / SQRT2;
    wsum += data[o + 3]! / 255;
  }
  const unweighted = wsum <= EPS;
  if (unweighted) wsum = n;
  const mean: [number, number, number] = [0, 0, 0];
  const std: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c += 1) {
    let sum = 0;
    for (let i = 0; i < n; i += 1) sum += lab[i * 3 + c]! * (unweighted ? 1 : data[i * 4 + 3]! / 255);
    mean[c] = sum / wsum;
    let spread = 0;
    for (let i = 0; i < n; i += 1) spread += (unweighted ? 1 : data[i * 4 + 3]! / 255) * (lab[i * 3 + c]! - mean[c]!) ** 2;
    std[c] = Math.sqrt(spread / wsum);
  }
  return { mean, std };
}

/** The transfer from encoded RGB (0..1) to linear RGB (0..1). */
export function createColorTransfer(src: Stats, ref: Stats) {
  // Per-channel scale = σ_ref/σ_src (1 when the source channel is flat).
  const scale0 = src.std[0] > EPS ? ref.std[0] / src.std[0] : 1;
  const scale1 = src.std[1] > EPS ? ref.std[1] / src.std[1] : 1;
  const scale2 = src.std[2] > EPS ? ref.std[2] / src.std[2] : 1;
  const srcMean0 = src.mean[0];
  const srcMean1 = src.mean[1];
  const srcMean2 = src.mean[2];
  const refMean0 = ref.mean[0];
  const refMean1 = ref.mean[1];
  const refMean2 = ref.mean[2];

  return (R0: number, G0: number, B0: number, output: Float32Array, offset: number) => {
    const lL0 = Math.log10(0.3811 * R0 + 0.5783 * G0 + 0.0402 * B0 + EPS);
    const lM0 = Math.log10(0.1967 * R0 + 0.7244 * G0 + 0.0782 * B0 + EPS);
    const lS0 = Math.log10(0.0241 * R0 + 0.1288 * G0 + 0.8444 * B0 + EPS);
    const l = (lL0 + lM0 + lS0) / SQRT3;
    const a = (lL0 + lM0 - 2 * lS0) / SQRT6;
    const b = (lL0 - lM0) / SQRT2;

    const nl = (l - srcMean0) * scale0 + refMean0;
    const na = (a - srcMean1) * scale1 + refMean1;
    const nb = (b - srcMean2) * scale2 + refMean2;

    const lL = nl / SQRT3 + na / SQRT6 + nb / SQRT2;
    const lM = nl / SQRT3 + na / SQRT6 - nb / SQRT2;
    const lS = nl / SQRT3 - (2 * na) / SQRT6;
    const L = 10 ** lL - EPS;
    const M = 10 ** lM - EPS;
    const S = 10 ** lS - EPS;
    output[offset] = encodeLinear(4.4679 * L - 3.5873 * M + 0.1193 * S);
    output[offset + 1] = encodeLinear(-1.2186 * L + 2.3809 * M - 0.1624 * S);
    output[offset + 2] = encodeLinear(0.0497 * L - 0.2439 * M + 1.2045 * S);
  };
}

function encodeLinear(value: number): number {
  return srgbToLinearChannel(Math.max(0, Math.min(1, value)));
}

/** So many of the photo's pixels, gone over so often, settle the table. */
const FIT_PIXELS = 16_000;
const FIT_PASSES = 4;
/** How far each pixel moves the corners around it toward its own color. */
const FIT_SHARE = 0.5;
/** In the darkest cell a channel without light is read at this share of a step: hardly a photo has the pure colors of its corners. */
const DARKEST_SHARE = 0.3;

/**
 * The table's steps are even in linear light, so its first one spans a fifth of the tones, between corners of pure color. Mixed
 * from those, brown hair turns red and dark leaves turn brown. This moves the corners until the photo's own colors come out as `apply` gives them.
 */
function fitToPhoto(data: Float32Array, size: number, photo: ColorImage, apply: ReturnType<typeof createColorTransfer>): void {
  const last = size - 1;
  const step = Math.max(1, Math.floor(photo.data.length / 4 / FIT_PIXELS)) * 4;
  const wanted = new Float32Array(3);
  const weights = new Float64Array(8);
  const corners = new Int32Array(8);
  for (let pass = 0; pass < FIT_PASSES; pass += 1) {
    for (let at = 0; at < photo.data.length; at += step) {
      if (photo.data[at + 3]! < 128) continue;
      const [r, g, b] = [photo.data[at]! / 255, photo.data[at + 1]! / 255, photo.data[at + 2]! / 255];
      const [x, y, z] = [srgbToLinearChannel(r) * last, srgbToLinearChannel(g) * last, srgbToLinearChannel(b) * last];
      const [x0, y0, z0] = [Math.min(last - 1, Math.floor(x)), Math.min(last - 1, Math.floor(y)), Math.min(last - 1, Math.floor(z))];
      let squares = 0;
      for (let corner = 0; corner < 8; corner += 1) {
        const [cx, cy, cz] = [corner & 1, (corner >> 1) & 1, corner >> 2];
        const weight = (cx ? x - x0 : 1 - x + x0) * (cy ? y - y0 : 1 - y + y0) * (cz ? z - z0 : 1 - z + z0);
        weights[corner] = weight;
        corners[corner] = (((z0 + cz) * size + y0 + cy) * size + x0 + cx) * 3;
        squares += weight ** 2;
      }
      apply(r, g, b, wanted, 0);
      for (let channel = 0; channel < 3; channel += 1) {
        let mixed = 0;
        for (let corner = 0; corner < 8; corner += 1) mixed += weights[corner]! * data[corners[corner]! + channel]!;
        const move = ((wanted[channel]! - mixed) / squares) * FIT_SHARE;
        for (let corner = 0; corner < 8; corner += 1) {
          const node = corners[corner]! + channel;
          data[node] = Math.min(1, Math.max(0, data[node]! + weights[corner]! * move));
        }
      }
    }
  }
}

/** The look that gives `target` the colors of `reference`, as a table over linear RGB. */
export function createMatchColorCube(target: ColorImage, reference: ColorImage, title: string): CubeLut3D {
  const hasVisiblePixels = (image: ColorImage) => image.data.some((value, index) => index % 4 === 3 && value > 0);
  if (!hasVisiblePixels(target) || !hasVisiblePixels(reference)) throw new Error('Color matching needs visible pixels in both samples.');
  const apply = createColorTransfer(
    labStats(target.data, target.width, target.height), labStats(reference.data, reference.width, reference.height),
  );
  const size = DOCUMENT_LUT_MAX_SIZE;
  const encodedInputs = Array.from({ length: size }, (_, i) => linearToSrgbChannel(i / (size - 1)));
  const darkest = linearToSrgbChannel(DARKEST_SHARE / (size - 1));
  const read = (index: number, inDarkestCell: boolean) => index === 0 && inDarkestCell ? darkest : encodedInputs[index]!;
  const data = new Float32Array(size ** 3 * 3);
  let offset = 0;
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        const inDarkestCell = Math.max(r, g, b) === 1;
        apply(read(r, inDarkestCell), read(g, inDarkestCell), read(b, inDarkestCell), data, offset);
        offset += 3;
      }
    }
  }
  fitToPhoto(data, size, target, apply);
  return { title, size, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data };
}
