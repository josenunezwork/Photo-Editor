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

function linearToSrgbByteFast(value: number): number {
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

function* ensureLinearEncodeBytesSteps(): Generator<void, void, void> {
  if (linearEncodeBytes) return;
  const table = new Uint8Array(LINEAR_ENCODE_BUCKETS + 1);
  for (let index = 0; index <= LINEAR_ENCODE_BUCKETS; index += 1) {
    table[index] = Math.round(linearToSrgbChannel(index / LINEAR_ENCODE_BUCKETS) * 255);
    if ((index + 1) % 512 === 0) yield;
  }
  linearEncodeBytes = table;
}

/**
 * Seam carving — content-aware image resizing.
 *
 * This is the algorithm behind GIMP's "Liquid Rescale" plugin and Photoshop's
 * "Content-Aware Scale": instead of squashing the whole frame uniformly, it
 * repeatedly removes (or inserts) the lowest-energy connected path of pixels — a
 * "seam" — so that visually important regions keep their proportions while flat
 * areas (sky, walls, water) absorb the size change.
 *
 * Pipeline (all pure, deterministic, no GPU):
 *   1. energy map      — dual-gradient magnitude per pixel (Sobel-like)
 *   2. cumulative cost — dynamic program over the energy map
 *   3. seam backtrack  — argmin path from the cheapest endpoint
 *   4. remove / insert — shrink or grow by one column, repeat
 *
 * Vertical seams change width; horizontal seams change height (handled by
 * transposing and reusing the vertical machinery). An optional per-pixel weight
 * field lets callers protect content (bias energy up) or mark it for removal
 * (bias energy down) — the field is carved in lockstep with the image.
 *
 * Reference: Avidan & Shamir, "Seam Carving for Content-Aware Image Resizing"
 * (SIGGRAPH 2007).
 */

/** An RGBA8 image buffer (sRGB bytes, non-premultiplied). */
export interface CarveImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface SeamCarveOptions {
  /**
   * Per-pixel additive energy bias, document-aligned to the image
   * (length = width * height). Positive values protect a region (its seams cost
   * more, so they are removed last / inserted first); negative values mark a
   * region for early removal. Carried through every seam operation so it stays
   * aligned to the live pixels.
   */
  weights?: Float32Array;
}

/** Large bias added/subtracted per unit weight so protect/remove dominate gradient energy. */
const WEIGHT_SCALE = 1e5;

function cloneImage(img: CarveImage): CarveImage {
  return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
}

function drainSync<T>(steps: Generator<void, T, void>): T {
  let next = steps.next();
  while (!next.done) next = steps.next();
  return next.value;
}

/** Replicate-edge index clamp. */
function clampIndex(value: number, max: number): number {
  if (value < 0) return 0;
  if (value > max) return max;
  return value;
}

/**
 * Interpolate encoded, straight-alpha RGBA source texels in premultiplied
 * linear-light space, then return the result to the document's straight sRGB
 * representation. A fully transparent result has no premultiplied colour to
 * unpremultiply, so it instead preserves its straight colour by interpolating
 * that colour in linear light. This avoids gamma-dark interpolation without
 * destroying hidden RGB in exact transparent texels.
 */
function interpolateRgbaLinearPremultiplied(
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
 * Dual-gradient energy: for each pixel, the sum over the R/G/B channels of the
 * squared central difference in x plus the squared central difference in y.
 * Borders replicate the edge pixel. Returns one float per pixel.
 *
 * A higher value means a stronger local edge — seams avoid these, so edges and
 * detail are preserved while flat regions are carved away.
 */
export function computeEnergy(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  weights?: Float32Array,
): Float32Array {
  const energy = new Float32Array(width * height);

  for (let y = 0; y < height; y += 1) {
    const yUp = clampIndex(y - 1, height - 1);
    const yDown = clampIndex(y + 1, height - 1);

    for (let x = 0; x < width; x += 1) {
      const xLeft = clampIndex(x - 1, width - 1);
      const xRight = clampIndex(x + 1, width - 1);

      const left = (y * width + xLeft) * 4;
      const right = (y * width + xRight) * 4;
      const up = (yUp * width + x) * 4;
      const down = (yDown * width + x) * 4;

      let gradient = 0;
      for (let c = 0; c < 3; c += 1) {
        const dx = data[right + c] - data[left + c];
        const dy = data[down + c] - data[up + c];
        gradient += dx * dx + dy * dy;
      }

      let value = Math.sqrt(gradient);
      if (weights) {
        value += weights[y * width + x] * WEIGHT_SCALE;
      }
      // Energy is non-negative; a strong "remove" bias can push it down, but the
      // DP only needs relative ordering, so allow negatives.
      energy[y * width + x] = value;
    }
  }

  return energy;
}

/**
 * Find the minimum-energy top-to-bottom seam via dynamic programming.
 * Returns an array of length `height` giving the x coordinate in each row.
 */
export function findVerticalSeam(energy: Float32Array, width: number, height: number): Int32Array {
  if (width <= 1) {
    return new Int32Array(height); // single column — seam is x=0 everywhere
  }

  // Cumulative cost and backpointer (relative: -1, 0, +1) per pixel.
  const cost = new Float32Array(width * height);
  const back = new Int8Array(width * height);

  for (let x = 0; x < width; x += 1) {
    cost[x] = energy[x];
  }

  for (let y = 1; y < height; y += 1) {
    const row = y * width;
    const prev = (y - 1) * width;
    for (let x = 0; x < width; x += 1) {
      let best = cost[prev + x];
      let dir = 0;

      if (x > 0 && cost[prev + x - 1] < best) {
        best = cost[prev + x - 1];
        dir = -1;
      }
      if (x < width - 1 && cost[prev + x + 1] < best) {
        best = cost[prev + x + 1];
        dir = 1;
      }

      cost[row + x] = energy[row + x] + best;
      back[row + x] = dir;
    }
  }

  // Cheapest endpoint on the bottom row.
  const lastRow = (height - 1) * width;
  let endX = 0;
  let endCost = cost[lastRow];
  for (let x = 1; x < width; x += 1) {
    if (cost[lastRow + x] < endCost) {
      endCost = cost[lastRow + x];
      endX = x;
    }
  }

  // Backtrack up.
  const seam = new Int32Array(height);
  let x = endX;
  for (let y = height - 1; y >= 0; y -= 1) {
    seam[y] = x;
    x += back[y * width + x];
    x = clampIndex(x, width - 1);
  }

  return seam;
}

/** Remove one vertical seam from an RGBA image, returning a width-1 image. */
export function removeVerticalSeam(img: CarveImage, seam: Int32Array): CarveImage {
  const { width, height, data } = img;
  const newWidth = Math.max(1, width - 1);
  const out = new Uint8ClampedArray(newWidth * height * 4);

  for (let y = 0; y < height; y += 1) {
    const remove = seam[y];
    let writeX = 0;
    for (let x = 0; x < width; x += 1) {
      if (x === remove) continue;
      const src = (y * width + x) * 4;
      const dst = (y * newWidth + writeX) * 4;
      out[dst] = data[src];
      out[dst + 1] = data[src + 1];
      out[dst + 2] = data[src + 2];
      out[dst + 3] = data[src + 3];
      writeX += 1;
    }
  }

  return { width: newWidth, height, data: out };
}

/**
 * Locate `count` distinct low-energy vertical seams in the *original* coordinate
 * space. Works by carving a scratch copy one seam at a time while keeping an
 * index map back to original columns, so the returned seams (one x per row each)
 * reference distinct original columns and can be removed or inserted in a single
 * pass over the untouched image. The initial energy map is complete; after
 * each removal, unchanged entries are compacted byte-for-byte and only the
 * dependency-affected seam neighbourhood is recomputed. This preserves the
 * iterative one-at-a-time result without reallocating the full image each step.
 */
export function* findLowestVerticalSeamsSteps(img: CarveImage, count: number, weights?: Float32Array): Generator<void, Int32Array[], void> {
  const { width, height } = img;
  if (count <= 0 || width <= 1) return [];

  // Ping-pong buffers + scratch arrays allocated ONCE (not per seam), so finding
  // many seams stays O(seams × W × H) in compute without multi-GB GC churn. Only
  // the first `curWidth × height` entries of each buffer are live at any step.
  let srcData = new Uint8ClampedArray(img.data);
  let dstData = new Uint8ClampedArray(width * height * 4);
  let srcMap = new Int32Array(width * height);
  let dstMap = new Int32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    srcMap[i] = i % width;
    if ((i + 1) % 16_384 === 0) yield;
  }
  let srcW: Float32Array | undefined = weights ? new Float32Array(weights) : undefined;
  let dstW: Float32Array | undefined = weights ? new Float32Array(width * height) : undefined;

  let srcEnergy = new Float32Array(width * height);
  let dstEnergy = new Float32Array(width * height);
  let previousCost = new Float32Array(width);
  let currentCost = new Float32Array(width);
  const back = new Int8Array(width * height);
  const seam = new Int32Array(height);

  const seams: Int32Array[] = [];
  let curWidth = width;

  for (let s = 0; s < count && curWidth > 1; s += 1) {
    if (s === 0) {
      // --- dual-gradient energy (replicate borders) ---
      for (let y = 0; y < height; y += 1) {
        const yUp = y > 0 ? y - 1 : 0;
        const yDown = y < height - 1 ? y + 1 : height - 1;
        const row = y * curWidth;
        for (let x = 0; x < curWidth; x += 1) {
          const xL = x > 0 ? x - 1 : 0;
          const xR = x < curWidth - 1 ? x + 1 : curWidth - 1;
          const li = (row + xL) * 4;
          const ri = (row + xR) * 4;
          const ui = (yUp * curWidth + x) * 4;
          const di = (yDown * curWidth + x) * 4;
          let g = 0;
          for (let c = 0; c < 3; c += 1) {
            const dx = srcData[ri + c] - srcData[li + c];
            const dy = srcData[di + c] - srcData[ui + c];
            g += dx * dx + dy * dy;
          }
          srcEnergy[row + x] = Math.sqrt(g) + (srcW ? srcW[row + x] * WEIGHT_SCALE : 0);
        }
        if ((y + 1) % 16 === 0) yield;
      }
      yield;
    }

    // --- cumulative-cost dynamic program ---
    previousCost.set(srcEnergy.subarray(0, curWidth));
    for (let y = 1; y < height; y += 1) {
      const row = y * curWidth;
      for (let x = 0; x < curWidth; x += 1) {
        let best = previousCost[x];
        let dir = 0;
        if (x > 0 && previousCost[x - 1] < best) {
          best = previousCost[x - 1];
          dir = -1;
        }
        if (x < curWidth - 1 && previousCost[x + 1] < best) {
          best = previousCost[x + 1];
          dir = 1;
        }
        currentCost[x] = srcEnergy[row + x] + best;
        back[row + x] = dir;
      }
      const previous = previousCost;
      previousCost = currentCost;
      currentCost = previous;
      if ((y + 1) % 16 === 0) yield;
    }
    yield;

    // --- backtrack the cheapest seam ---
    let endX = 0;
    let endCost = previousCost[0];
    for (let x = 1; x < curWidth; x += 1) {
      if (previousCost[x] < endCost) {
        endCost = previousCost[x];
        endX = x;
      }
    }
    let cx = endX;
    const originalSeam = new Int32Array(height);
    for (let y = height - 1; y >= 0; y -= 1) {
      seam[y] = cx;
      originalSeam[y] = srcMap[y * curWidth + cx];
      cx += back[y * curWidth + cx];
      if (cx < 0) cx = 0;
      else if (cx > curWidth - 1) cx = curWidth - 1;
    }
    seams.push(originalSeam);

    // The final seam is returned in original coordinates; no caller observes
    // the scratch image after it, so its compaction and energy refresh are dead
    // work. A width of two also cannot supply a subsequent distinct seam.
    if (s + 1 >= count || curWidth <= 2) break;

    // --- compact src → dst (colour + index map + weights + cached energy) ---
    const nextWidth = curWidth - 1;
    for (let y = 0; y < height; y += 1) {
      const remove = seam[y];
      const srcRow = y * curWidth;
      const dstRow = y * nextWidth;
      const leftBytes = remove * 4;
      const srcByte = srcRow * 4;
      const dstByte = dstRow * 4;
      dstData.set(srcData.subarray(srcByte, srcByte + leftBytes), dstByte);
      dstData.set(srcData.subarray(srcByte + leftBytes + 4, srcByte + curWidth * 4), dstByte + leftBytes);
      dstMap.set(srcMap.subarray(srcRow, srcRow + remove), dstRow);
      dstMap.set(srcMap.subarray(srcRow + remove + 1, srcRow + curWidth), dstRow + remove);
      dstEnergy.set(srcEnergy.subarray(srcRow, srcRow + remove), dstRow);
      dstEnergy.set(srcEnergy.subarray(srcRow + remove + 1, srcRow + curWidth), dstRow + remove);
      if (srcW && dstW) {
        dstW.set(srcW.subarray(srcRow, srcRow + remove), dstRow);
        dstW.set(srcW.subarray(srcRow + remove + 1, srcRow + curWidth), dstRow + remove);
      }
      if ((y + 1) % 16 === 0) yield;
    }
    yield;

    // Removing a connected seam only changes dual-gradient neighbours in the
    // three rows it touches. All other compacted energy entries describe the
    // same surviving texels and can be reused byte-for-byte.
    for (let y = 0; y < height; y += 1) {
      const seamAbove = seam[y > 0 ? y - 1 : y];
      const seamHere = seam[y];
      const seamBelow = seam[y < height - 1 ? y + 1 : y];
      const first = Math.max(0, Math.min(seamAbove, seamHere, seamBelow) - 1);
      const last = Math.min(nextWidth - 1, Math.max(seamAbove, seamHere, seamBelow) + 1);
      const yUp = y > 0 ? y - 1 : 0;
      const yDown = y < height - 1 ? y + 1 : height - 1;
      const row = y * nextWidth;
      for (let x = first; x <= last; x += 1) {
        const xL = x > 0 ? x - 1 : 0;
        const xR = x < nextWidth - 1 ? x + 1 : nextWidth - 1;
        const li = (row + xL) * 4;
        const ri = (row + xR) * 4;
        const ui = (yUp * nextWidth + x) * 4;
        const di = (yDown * nextWidth + x) * 4;
        let g = 0;
        for (let c = 0; c < 3; c += 1) {
          const dx = dstData[ri + c] - dstData[li + c];
          const dy = dstData[di + c] - dstData[ui + c];
          g += dx * dx + dy * dy;
        }
        dstEnergy[row + x] = Math.sqrt(g) + (dstW ? dstW[row + x] * WEIGHT_SCALE : 0);
      }
      if ((y + 1) % 16 === 0) yield;
    }
    yield;

    // swap buffers
    const t = srcData;
    srcData = dstData;
    dstData = t;
    const tm = srcMap;
    srcMap = dstMap;
    dstMap = tm;
    const te = srcEnergy;
    srcEnergy = dstEnergy;
    dstEnergy = te;
    if (srcW && dstW) {
      const tw = srcW;
      srcW = dstW;
      dstW = tw;
    }
    curWidth = nextWidth;
  }

  return seams;
}

/** Synchronous compatibility wrapper over {@link findLowestVerticalSeamsSteps}. */
export function findLowestVerticalSeams(img: CarveImage, count: number, weights?: Float32Array): Int32Array[] {
  return drainSync(findLowestVerticalSeamsSteps(img, count, weights));
}

/**
 * Insert `count` vertical seams, growing the image width. Each inserted column
 * is the average of its horizontal neighbours so the addition is smooth. At most
 * `width - 1` distinct seams exist, so a single call adds up to width-1 columns
 * ({@link carveWidth} loops for larger growth). The output width tracks the
 * number of seams actually found, so no column is ever left uninitialized.
 */
export function insertVerticalSeams(img: CarveImage, count: number, weights?: Float32Array): CarveImage {
  const { width, height, data } = img;
  // findLowestVerticalSeams can return at most width-1 distinct seams (its
  // scratch copy bottoms out at one column), so cap the request to match.
  const safeCount = Math.min(count, Math.max(0, width - 1));
  if (safeCount <= 0) return cloneImage(img);
  if (!linearEncodeBytes) drainSync(ensureLinearEncodeBytesSteps());

  const seams = findLowestVerticalSeams(img, safeCount, weights);
  const insertCount = seams.length;
  if (insertCount <= 0) return cloneImage(img);

  // Per row, how many inserts happen at each original column.
  const insertsAt: number[][] = Array.from({ length: height }, () => []);
  for (const seam of seams) {
    for (let y = 0; y < height; y += 1) {
      insertsAt[y].push(seam[y]);
    }
  }

  const newWidth = width + insertCount;
  const out = new Uint8ClampedArray(newWidth * height * 4);

  for (let y = 0; y < height; y += 1) {
    const columns = insertsAt[y].slice().sort((a, b) => a - b);
    let ci = 0;
    let writeX = 0;
    for (let x = 0; x < width; x += 1) {
      const src = (y * width + x) * 4;
      const dst = (y * newWidth + writeX) * 4;
      out[dst] = data[src];
      out[dst + 1] = data[src + 1];
      out[dst + 2] = data[src + 2];
      out[dst + 3] = data[src + 3];
      writeX += 1;

      // Emit one duplicated column per scheduled insert at this x.
      while (ci < columns.length && columns[ci] === x) {
        const rightX = clampIndex(x + 1, width - 1);
        const right = (y * width + rightX) * 4;
        const ins = (y * newWidth + writeX) * 4;
        interpolateRgbaLinearPremultiplied(
          data,
          out,
          ins,
          linearToSrgbByteFast,
          src,
          0.5,
          right,
          0.5,
          src,
          0,
          src,
          0,
        );
        writeX += 1;
        ci += 1;
      }
    }
  }

  return { width: newWidth, height, data: out };
}

export function* insertVerticalSeamsSteps(img: CarveImage, count: number, weights?: Float32Array): Generator<void, CarveImage, void> {
  const { width, height, data } = img;
  const safeCount = Math.min(count, Math.max(0, width - 1));
  if (safeCount <= 0) return cloneImage(img);
  yield* ensureLinearEncodeBytesSteps();
  const seams = yield* findLowestVerticalSeamsSteps(img, safeCount, weights);
  if (seams.length <= 0) return cloneImage(img);
  const insertsAt: number[][] = Array.from({ length: height }, () => []);
  let scheduled = 0;
  for (const seam of seams) {
    for (let y = 0; y < height; y += 1) {
      insertsAt[y].push(seam[y]);
      scheduled += 1;
      if (scheduled % 16_384 === 0) yield;
    }
  }
  const newWidth = width + seams.length;
  const out = new Uint8ClampedArray(newWidth * height * 4);
  for (let y = 0; y < height; y += 1) {
    const columns = insertsAt[y].slice().sort((a, b) => a - b);
    let ci = 0; let writeX = 0;
    for (let x = 0; x < width; x += 1) {
      const source = (y * width + x) * 4;
      const destination = (y * newWidth + writeX) * 4;
      out[destination] = data[source]; out[destination + 1] = data[source + 1];
      out[destination + 2] = data[source + 2]; out[destination + 3] = data[source + 3]; writeX += 1;
      while (ci < columns.length && columns[ci] === x) {
        const right = (y * width + clampIndex(x + 1, width - 1)) * 4;
        interpolateRgbaLinearPremultiplied(
          data,
          out,
          (y * newWidth + writeX) * 4,
          linearToSrgbByteFast,
          source,
          0.5,
          right,
          0.5,
          source,
          0,
          source,
          0,
        );
        writeX += 1; ci += 1;
      }
    }
    if ((y + 1) % 16 === 0) yield;
  }
  yield;
  return { width: newWidth, height, data: out };
}

/**
 * Remove a batch of distinct vertical seams in a single compaction pass.
 * `seams` must reference distinct original columns per row (as produced by
 * {@link findLowestVerticalSeams}). Returns a width-(seams.length) image.
 */
export function removeVerticalSeamsBatch(img: CarveImage, seams: Int32Array[]): CarveImage {
  const { width, height, data } = img;
  const removeCount = seams.length;
  const newWidth = Math.max(1, width - removeCount);
  const out = new Uint8ClampedArray(newWidth * height * 4);
  const removeRow = new Uint8Array(width);

  for (let y = 0; y < height; y += 1) {
    removeRow.fill(0);
    for (const seam of seams) {
      const x = seam[y];
      if (x >= 0 && x < width) removeRow[x] = 1;
    }
    let writeX = 0;
    for (let x = 0; x < width && writeX < newWidth; x += 1) {
      if (removeRow[x]) continue;
      const src = (y * width + x) * 4;
      const dst = (y * newWidth + writeX) * 4;
      out[dst] = data[src];
      out[dst + 1] = data[src + 1];
      out[dst + 2] = data[src + 2];
      out[dst + 3] = data[src + 3];
      writeX += 1;
    }
  }

  return { width: newWidth, height, data: out };
}

export function* removeVerticalSeamsBatchSteps(img: CarveImage, seams: Int32Array[]): Generator<void, CarveImage, void> {
  const { width, height, data } = img;
  const newWidth = Math.max(1, width - seams.length);
  const out = new Uint8ClampedArray(newWidth * height * 4);
  const removeRow = new Uint8Array(width);
  for (let y = 0; y < height; y += 1) {
    removeRow.fill(0);
    for (const seam of seams) if (seam[y] >= 0 && seam[y] < width) removeRow[seam[y]] = 1;
    let writeX = 0;
    for (let x = 0; x < width && writeX < newWidth; x += 1) {
      if (removeRow[x]) continue;
      const source = (y * width + x) * 4;
      const destination = (y * newWidth + writeX) * 4;
      out[destination] = data[source]; out[destination + 1] = data[source + 1];
      out[destination + 2] = data[source + 2]; out[destination + 3] = data[source + 3];
      writeX += 1;
    }
    if ((y + 1) % 16 === 0) yield;
  }
  yield;
  return { width: newWidth, height, data: out };
}

/** Transpose an RGBA image (swap rows/columns) so vertical machinery handles horizontal seams. */
export function transposeImage(img: CarveImage): CarveImage {
  const { width, height, data } = img;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const src = (y * width + x) * 4;
      const dst = (x * height + y) * 4;
      out[dst] = data[src];
      out[dst + 1] = data[src + 1];
      out[dst + 2] = data[src + 2];
      out[dst + 3] = data[src + 3];
    }
  }
  return { width: height, height: width, data: out };
}

export function* transposeImageSteps(img: CarveImage): Generator<void, CarveImage, void> {
  const { width, height, data } = img;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const source = (y * width + x) * 4;
      const destination = (x * height + y) * 4;
      out[destination] = data[source]; out[destination + 1] = data[source + 1];
      out[destination + 2] = data[source + 2]; out[destination + 3] = data[source + 3];
    }
    if ((y + 1) % 16 === 0) yield;
  }
  yield;
  return { width: height, height: width, data: out };
}

function* transposeScalarSteps(field: Float32Array, width: number, height: number): Generator<void, Float32Array, void> {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      out[x * height + y] = field[y * width + x];
    }
    if ((y + 1) % 16 === 0) yield;
  }
  yield;
  return out;
}

/** Carve (remove or insert seams) along width to reach `targetWidth`. */
export function carveWidth(img: CarveImage, targetWidth: number, weights?: Float32Array): CarveImage {
  return drainSync(carveWidthSteps(img, targetWidth, weights));
}

/** Cooperative width-carving path; sync callers retain {@link carveWidth}. */
export function* carveWidthSteps(img: CarveImage, targetWidth: number, weights?: Float32Array): Generator<void, CarveImage, void> {
  const target = Math.max(1, Math.round(targetWidth));
  if (target === img.width) return cloneImage(img);
  if (target < img.width) {
    const removals = Math.min(img.width - target, img.width - 1);
    const seams = yield* findLowestVerticalSeamsSteps(img, removals, weights);
    return yield* removeVerticalSeamsBatchSteps(img, seams);
  }
  let current = cloneImage(img);
  let currentWeights = weights ? new Float32Array(weights) : undefined;
  while (current.width < target) {
    const before = current.width;
    current = yield* insertVerticalSeamsSteps(current, target - current.width, currentWeights);
    currentWeights = undefined;
    if (current.width <= before) break;
  }
  if (current.width !== target) return yield* resampleBilinearSteps(current, target, current.height);
  return current;
}

/** Carve along height to reach `targetHeight` (via transpose + width carve). */
export function carveHeight(img: CarveImage, targetHeight: number, weights?: Float32Array): CarveImage {
  return drainSync(carveHeightSteps(img, targetHeight, weights));
}

export function* carveHeightSteps(img: CarveImage, targetHeight: number, weights?: Float32Array): Generator<void, CarveImage, void> {
  const transposedWeights = weights ? yield* transposeScalarSteps(weights, img.width, img.height) : undefined;
  const transposed = yield* transposeImageSteps(img);
  const carved = yield* carveWidthSteps(transposed, targetHeight, transposedWeights);
  return yield* transposeImageSteps(carved);
}

/**
 * Content-aware resize to (targetWidth, targetHeight). Width is carved first,
 * then height. Either dimension may grow or shrink. The optional weight field
 * protects (positive) or removes (negative) regions and is only honoured for the
 * width pass (it would no longer be aligned after the first transpose+grow).
 */
export function seamCarve(
  img: CarveImage,
  targetWidth: number,
  targetHeight: number,
  options: SeamCarveOptions = {},
): CarveImage {
  return drainSync(seamCarveSteps(img, targetWidth, targetHeight, options));
}

/**
 * Cooperative content-aware resize path. It publishes only a completed image;
 * callers may abandon the iterator before that point without observing buffers.
 */
export function* seamCarveSteps(
  img: CarveImage,
  targetWidth: number,
  targetHeight: number,
  options: SeamCarveOptions = {},
): Generator<void, CarveImage, void> {
  const widthCarved = yield* carveWidthSteps(img, targetWidth, options.weights);
  // Height carving uses the same vertical iterator after stepped transposes.
  return yield* carveHeightSteps(widthCarved, targetHeight);
}

/** Longest working edge a content-aware resize is allowed to carve at. */
export const CARVE_WORKING_CAP = 1000;

/** A bounded working resolution for one content-aware resize. */
export interface CarveWorkingPlan {
  /** Uniform scale, in (0, 1], applied to **both** the source copy and the carve target. */
  scale: number;
  /** Carve target width at `scale` (>= 1). */
  width: number;
  /** Carve target height at `scale` (>= 1). */
  height: number;
}

/**
 * Choose the working resolution for a content-aware resize.
 *
 * Seam work is driven by the *widest* image the carve ever holds, which is the
 * larger of the source and the target — every removal and every insertion
 * re-runs energy + the cost DP + a compaction over the whole live scratch, so
 * the cost grows with the sum of the intermediate widths. Capping the source
 * alone leaves an enlargement unbounded: a 1000x1000 source grown to 4096x1000
 * is under a 1000px source cap yet reaches ~1e10 elementary iterations, which is
 * minutes of frozen tab.
 *
 * One scale is applied to both ends. Scaling only one of them just relocates the
 * blow-up (a 1000-wide source carved down to a 244-wide target is ~3e9
 * iterations), because the carve still starts or ends outside the box.
 * The caller resamples the result to the exact requested size afterward.
 */
export function planCarveWorking(
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
  cap: number = CARVE_WORKING_CAP,
): CarveWorkingPlan {
  const limit = Math.max(1, cap);
  const longestSource = Math.max(1, sourceWidth, sourceHeight);
  const longestTarget = Math.max(1, targetWidth, targetHeight);
  const scale = Math.min(1, limit / longestSource, limit / longestTarget);
  return {
    scale,
    width: Math.max(1, Math.round(targetWidth * scale)),
    height: Math.max(1, Math.round(targetHeight * scale)),
  };
}

/**
 * Bilinear RGBA resample to exact dimensions. Used to (a) bound the working
 * resolution before carving large images and (b) restore the caller's exact
 * requested output dimensions afterward. A 1:1 resample returns an identical
 * copy (no softening), so it is safe to route every result through it.
 */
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
