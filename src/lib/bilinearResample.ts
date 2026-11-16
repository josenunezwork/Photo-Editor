import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

const SRGB8_TO_LINEAR = Float64Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));

/**
 * An exact encoded-byte cache. A bucket is only used when its two endpoint
 * bytes agree; the rounded sRGB byte map is monotonic, including across the
 * transfer curve's tiny real-valued transition discontinuity, so every value
 * in that bucket has the same byte. Boundary buckets retain the authoritative
 * encoder, avoiding exponentiation without approximating a threshold.
 */
const LINEAR_ENCODE_BUCKETS = 65_536;
let linearEncodeBytes: Uint8Array | undefined;

type LinearToSrgbByte = (value: number) => number;

export function linearToSrgbByteFast(value: number): number {
  if (linearEncodeBytes && value >= 0 && value < 1) {
    // In this range unsigned truncation is exactly floor, and both endpoints exist.
    const bucket = (value * LINEAR_ENCODE_BUCKETS) >>> 0;
    const lower = linearEncodeBytes[bucket];
    if (lower === linearEncodeBytes[bucket + 1]) return lower;
  }
  return Math.round(linearToSrgbChannel(value) * 255);
}

/**
 * The transfer-function reference path. Keep this separate from the bounded
 * lookup fast path so first-use worker chunks do not retain the LUT setup.
 */
function linearToSrgbByteUncached(value: number): number {
  return Math.round(linearToSrgbChannel(value) * 255);
}

export function* ensureLinearEncodeBytesSteps(): Generator<void, void, void> {
  if (linearEncodeBytes) return;
  const table = new Uint8Array(LINEAR_ENCODE_BUCKETS + 1);
  for (let index = 0; index <= LINEAR_ENCODE_BUCKETS; index += 1) {
    table[index] = Math.round(linearToSrgbChannel(index / LINEAR_ENCODE_BUCKETS) * 255);
    if ((index + 1) % 512 === 0) yield;
  }
  linearEncodeBytes = table;
}

export interface CarveImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

function drainSync<T>(steps: Generator<void, T, void>): T {
  let next = steps.next();
  while (!next.done) next = steps.next();
  return next.value;
}

/**
 * Interpolate encoded, straight-alpha RGBA source texels in premultiplied
 * linear-light space, then return the result to the document's straight sRGB
 * representation. A fully transparent result has no premultiplied colour to
 * unpremultiply, so it instead preserves its straight colour by interpolating
 * that colour in linear light. This avoids gamma-dark interpolation without
 * destroying hidden RGB in exact transparent texels.
 */
export function interpolateRgbaLinearPremultiplied(
  source: Uint8ClampedArray,
  destination: Uint8ClampedArray,
  destinationOffset: number,
  encodeByte: LinearToSrgbByte,
  firstOffset: number,
  firstWeight: number,
  secondOffset: number,
  secondWeight: number,
  thirdOffset: number,
  thirdWeight: number,
  fourthOffset: number,
  fourthWeight: number,
): void {
  const alpha = (source[firstOffset + 3] * firstWeight
    + source[secondOffset + 3] * secondWeight
    + source[thirdOffset + 3] * thirdWeight
    + source[fourthOffset + 3] * fourthWeight) / 255;
  const alphaByte = Math.round(alpha * 255);

  destination[destinationOffset + 3] = alphaByte;
  if (alpha === 0) {
    for (let channel = 0; channel < 3; channel += 1) {
      const straightLinear = SRGB8_TO_LINEAR[source[firstOffset + channel]] * firstWeight
        + SRGB8_TO_LINEAR[source[secondOffset + channel]] * secondWeight
        + SRGB8_TO_LINEAR[source[thirdOffset + channel]] * thirdWeight
        + SRGB8_TO_LINEAR[source[fourthOffset + channel]] * fourthWeight;
      destination[destinationOffset + channel] = encodeByte(straightLinear);
    }
    return;
  }

  for (let channel = 0; channel < 3; channel += 1) {
    const premultipliedLinear = SRGB8_TO_LINEAR[source[firstOffset + channel]]
      * (source[firstOffset + 3] / 255) * firstWeight
      + SRGB8_TO_LINEAR[source[secondOffset + channel]]
        * (source[secondOffset + 3] / 255) * secondWeight
      + SRGB8_TO_LINEAR[source[thirdOffset + channel]]
        * (source[thirdOffset + 3] / 255) * thirdWeight
      + SRGB8_TO_LINEAR[source[fourthOffset + channel]]
        * (source[fourthOffset + 3] / 255) * fourthWeight;
    destination[destinationOffset + channel] = encodeByte(premultipliedLinear / alpha);
  }
}

/**
 * Yielding exact bilinear resampling core. It never yields within a pixel, so
 * all arithmetic association and output bytes match the synchronous wrapper.
 */
function* resampleBilinearCoreSteps(
  img: CarveImage,
  targetWidth: number,
  targetHeight: number,
  encodeByte: LinearToSrgbByte,
  setupSteps: Iterable<void>,
): Generator<void, CarveImage, void> {
  const tw = Math.max(1, Math.round(targetWidth));
  const th = Math.max(1, Math.round(targetHeight));
  const { width, height, data } = img;
  if (tw === width && th === height) return { width, height, data: new Uint8ClampedArray(data) };

  const out = new Uint8ClampedArray(tw * th * 4);
  yield* setupSteps;
  const scaleX = width / tw;
  const scaleY = height / th;
  let pixelsSinceYield = 0;
  for (let y = 0; y < th; y += 1) {
    const sy = Math.min(height - 1, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = sy - y0;

    for (let x = 0; x < tw; x += 1) {
      const sx = Math.min(width - 1, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = sx - x0;
      const i00 = y0 * width * 4 + x0 * 4;
      const i01 = y0 * width * 4 + x1 * 4;
      const i10 = y1 * width * 4 + x0 * 4;
      const i11 = y1 * width * 4 + x1 * 4;
      const dst = (y * tw + x) * 4;

      interpolateRgbaLinearPremultiplied(
        data,
        out,
        dst,
        encodeByte,
        i00,
        (1 - fx) * (1 - fy),
        i01,
        fx * (1 - fy),
        i10,
        (1 - fx) * fy,
        i11,
        fx * fy,
      );
      pixelsSinceYield += 1;
      if (pixelsSinceYield === 512) {
        pixelsSinceYield = 0;
        yield;
      }
    }
  }

  return { width: tw, height: th, data: out };
}

/** Yielding optimized bilinear resampling with the bounded exact encode LUT. */
export function* resampleBilinearSteps(img: CarveImage, targetWidth: number, targetHeight: number): Generator<void, CarveImage, void> {
  return yield* resampleBilinearCoreSteps(
    img,
    targetWidth,
    targetHeight,
    linearToSrgbByteFast,
    ensureLinearEncodeBytesSteps(),
  );
}

/** Synchronous compatibility wrapper over {@link resampleBilinearSteps}. */
export function resampleBilinear(img: CarveImage, targetWidth: number, targetHeight: number): CarveImage {
  return drainSync(resampleBilinearSteps(img, targetWidth, targetHeight));
}

/**
 * Synchronous reference resampling for lazy worker callers. It shares the
 * exact arithmetic iterator with the optimized path, but deliberately avoids
 * the main-thread LUT and its first-use setup.
 */
export function resampleBilinearUncached(img: CarveImage, targetWidth: number, targetHeight: number): CarveImage {
  const steps = resampleBilinearCoreSteps(
    img,
    targetWidth,
    targetHeight,
    linearToSrgbByteUncached,
    [],
  );
  let next = steps.next();
  while (!next.done) next = steps.next();
  return next.value;
}
