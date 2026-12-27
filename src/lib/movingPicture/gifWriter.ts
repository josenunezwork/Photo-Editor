export interface GifStreamEncodeOptions {
  readonly width: number;
  readonly height: number;
  readonly frameCount: number;
  /** Returns RGBA bytes (`width * height * 4`) for frame `index`; the buffer may be reused across calls. */
  readonly renderFrame: (index: number) => Uint8ClampedArray;
  /** Default delay per frame in whole hundredths of a second when `frameDelaysCs` is omitted. */
  readonly delayCs: number;
  /** Optional per-frame delays in whole hundredths of a second (each >= 2). */
  readonly frameDelaysCs?: readonly number[];
  /** From 0 to 1, over both passes. */
  readonly onProgress?: (fraction: number) => void;
  /** Called partway through encoding with a photo-specific total byte estimate. */
  readonly onEstimateBytes?: (estimatedTotalBytes: number) => void;
}

/** 255 opaque colors + index 255 reserved for unchanged-pixel delta transparency. */
const MAX_OPAQUE_COLORS = 255;
const TRANSPARENT_INDEX = 255;
const MAX_PALETTE_SAMPLES = 36_000;
const MAX_PALETTE_FRAMES = 16;
const KMEANS_SAMPLE_CAP = 14_000;
const KMEANS_ITERATIONS = 2;
const PAIR_NEIGHBOR_COUNT = 20;

// YCbCr distance weights: the eye forgives small brightness noise far more than a wrong-hue pixel,
// so chroma (Cb, Cr) is counted 3× as heavily in distance (9× squared) across palette splitting,
// dither-pair selection, temporal locking, and lossy LZW matching.
const CHROMA_WEIGHT = 9;
const PALETTE_CHROMA_WEIGHT = 9;

// Integer BT.601 YCbCr lookup tables (Q8 fixed-point, shifted right by 8): zero float math per pixel.
// Y ∈ [0, 255], Cb ∈ [-128, 127], Cr ∈ [-128, 127].
const Y_R = new Int32Array(256);
const Y_G = new Int32Array(256);
const Y_B = new Int32Array(256);
const CB_R = new Int32Array(256);
const CB_G = new Int32Array(256);
const CB_B = new Int32Array(256);
const CR_R = new Int32Array(256);
const CR_G = new Int32Array(256);
const CR_B = new Int32Array(256);
for (let i = 0; i < 256; i += 1) {
  Y_R[i] = Math.round(0.299 * 256 * i);
  Y_G[i] = Math.round(0.587 * 256 * i);
  Y_B[i] = Math.round(0.114 * 256 * i);
  CB_R[i] = Math.round(-0.168736 * 256 * i);
  CB_G[i] = Math.round(-0.331264 * 256 * i);
  CB_B[i] = Math.round(0.5 * 256 * i);
  CR_R[i] = Math.round(0.5 * 256 * i);
  CR_G[i] = Math.round(-0.418688 * 256 * i);
  CR_B[i] = Math.round(-0.081312 * 256 * i);
}

// Sub-JND temporal stability deadzone (~6.5 Y units, <=2.1 CbCr units against the on-canvas pixel)
// eliminates resampling flicker without ever letting hue drift accumulate.
const TEMPORAL_TOL_SQ = 42;

// Contrast-adaptive lossy LZW thresholds in weighted YCbCr² (dY² + 9·(dCb² + dCr²)):
// tight in smooth skies & skin, moderate brightness slack in textured areas where the eye
// forgives luminance noise, while hard chroma caps against the true source pixel forbid
// isolated wrong-hue specks everywhere.
const LOSSY_SMOOTH_SQ = 64;
const LOSSY_MEDIUM_SQ = 600;
const LOSSY_HIGH_SQ = 960;
const LOSSY_TRANS_SQ = 100;
const LOSSY_SMOOTH_CHROMA_SQ = 25;
const LOSSY_MEDIUM_CHROMA_SQ = 64;
const LOSSY_HIGH_CHROMA_SQ = 81;
const LOSSY_TRANS_CHROMA_SQ = 25;
const LOSSY_Y_DAMPING = 0.72;
const LOSSY_C_DAMPING = 0.35;
const LOSSY_Y_CLAMP = 22;
const LOSSY_C_CLAMP = 4;
const LOSSY_CHILD_SCAN_CAP = 24;
const PAIR_MAX_SEG_SQ = 650;
const PAIR_MAX_CHROMA_SQ = 81;
const PAIR_CACHE_BITS = 17;
const PAIR_CACHE_SIZE = 1 << PAIR_CACHE_BITS;
const PAIR_CACHE_MASK = PAIR_CACHE_SIZE - 1;

/** 8×8 Bayer threshold matrix scaled to 0..255: stationary in screen space across frames. */
const BAYER8 = (() => {
  const matrix = new Uint8Array(64);
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      let value = 0;
      const xc = x ^ y;
      for (let bit = 2; bit >= 0; bit -= 1) {
        value = (value << 1) | ((y >> bit) & 1);
        value = (value << 1) | ((xc >> bit) & 1);
      }
      matrix[y * 8 + x] = Math.floor(((value + 0.5) / 64) * 256);
    }
  }
  return matrix;
})();

interface ColorBox {
  start: number;
  end: number;
  meanY: number;
  meanCb: number;
  meanCr: number;
  varY: number;
  varCb: number;
  varCr: number;
  score: number;
}

function computeBoxStats(
  samplesY: Int16Array,
  samplesCb: Int16Array,
  samplesCr: Int16Array,
  start: number,
  end: number,
): ColorBox {
  const count = end - start;
  let sumY = 0;
  let sumCb = 0;
  let sumCr = 0;
  for (let i = start; i < end; i += 1) {
    sumY += samplesY[i]!;
    sumCb += samplesCb[i]!;
    sumCr += samplesCr[i]!;
  }
  const meanY = sumY / count;
  const meanCb = sumCb / count;
  const meanCr = sumCr / count;
  let varY = 0;
  let varCb = 0;
  let varCr = 0;
  for (let i = start; i < end; i += 1) {
    const dy = samplesY[i]! - meanY;
    const dcb = samplesCb[i]! - meanCb;
    const dcr = samplesCr[i]! - meanCr;
    varY += dy * dy;
    varCb += dcb * dcb;
    varCr += dcr * dcr;
  }
  const score = varY + PALETTE_CHROMA_WEIGHT * (varCb + varCr);
  return { start, end, meanY, meanCb, meanCr, varY, varCb, varCr, score };
}

function partitionBox(
  samplesR: Uint8Array,
  samplesG: Uint8Array,
  samplesB: Uint8Array,
  samplesY: Int16Array,
  samplesCb: Int16Array,
  samplesCr: Int16Array,
  box: ColorBox,
): number {
  const wy = box.varY;
  const wcb = PALETTE_CHROMA_WEIGHT * box.varCb;
  const wcr = PALETTE_CHROMA_WEIGHT * box.varCr;
  const channel = wcb >= wy && wcb >= wcr ? samplesCb : wcr >= wy ? samplesCr : samplesY;
  const pivot = wcb >= wy && wcb >= wcr ? box.meanCb : wcr >= wy ? box.meanCr : box.meanY;

  let lo = box.start;
  let hi = box.end - 1;
  while (lo <= hi) {
    while (lo <= hi && channel[lo]! <= pivot) lo += 1;
    while (lo <= hi && channel[hi]! > pivot) hi -= 1;
    if (lo < hi) {
      const tr = samplesR[lo]!; samplesR[lo] = samplesR[hi]!; samplesR[hi] = tr;
      const tg = samplesG[lo]!; samplesG[lo] = samplesG[hi]!; samplesG[hi] = tg;
      const tb = samplesB[lo]!; samplesB[lo] = samplesB[hi]!; samplesB[hi] = tb;
      const ty = samplesY[lo]!; samplesY[lo] = samplesY[hi]!; samplesY[hi] = ty;
      const tcb = samplesCb[lo]!; samplesCb[lo] = samplesCb[hi]!; samplesCb[hi] = tcb;
      const tcr = samplesCr[lo]!; samplesCr[lo] = samplesCr[hi]!; samplesCr[hi] = tcr;
      lo += 1;
      hi -= 1;
    }
  }
  if (lo <= box.start || lo >= box.end) {
    return (box.start + box.end) >> 1;
  }
  return lo;
}

/**
 * Builds a single 255-color global palette sampled across the film via chroma-weighted
 * YCbCr variance-minimizing binary split + Lloyd refinement, dedicating finer hue
 * separation to skin, hair, and smooth skies while streaming one frame at a time.
 */
function* buildGlobalPaletteStream(
  frameCount: number,
  pixelCount: number,
  onProgress?: (fraction: number) => void,
): Generator<number, {
  readonly r: Uint8Array;
  readonly g: Uint8Array;
  readonly b: Uint8Array;
  readonly y: Int16Array;
  readonly cb: Int16Array;
  readonly cr: Int16Array;
  readonly count: number;
}, Uint8ClampedArray> {
  const sampleFrameCount = Math.min(frameCount, MAX_PALETTE_FRAMES);
  const targetPerFrame = Math.max(128, Math.min(pixelCount, Math.floor(MAX_PALETTE_SAMPLES / sampleFrameCount)));
  const stride = Math.max(1, Math.floor(pixelCount / targetPerFrame));
  const estimatedSamples = Math.min(
    MAX_PALETTE_SAMPLES + sampleFrameCount * 2,
    sampleFrameCount * Math.ceil(pixelCount / stride),
  );

  const samplesR = new Uint8Array(estimatedSamples);
  const samplesG = new Uint8Array(estimatedSamples);
  const samplesB = new Uint8Array(estimatedSamples);
  const samplesY = new Int16Array(estimatedSamples);
  const samplesCb = new Int16Array(estimatedSamples);
  const samplesCr = new Int16Array(estimatedSamples);
  let sampleCount = 0;

  for (let s = 0; s < sampleFrameCount; s += 1) {
    const f = sampleFrameCount === 1 ? 0 : Math.round((s * (frameCount - 1)) / (sampleFrameCount - 1));
    const rgba = yield f;
    // Offset starting phase across sampled frames so every spatial band is covered evenly.
    const offset = stride > 1 ? (s * 997) % stride : 0;
    for (let p = offset; p < pixelCount && sampleCount < estimatedSamples; p += stride) {
      const at = p * 4;
      const sr = rgba[at]!;
      const sg = rgba[at + 1]!;
      const sb = rgba[at + 2]!;
      samplesR[sampleCount] = sr;
      samplesG[sampleCount] = sg;
      samplesB[sampleCount] = sb;
      samplesY[sampleCount] = (Y_R[sr]! + Y_G[sg]! + Y_B[sb]! + 128) >> 8;
      samplesCb[sampleCount] = (CB_R[sr]! + CB_G[sg]! + CB_B[sb]! + 128) >> 8;
      samplesCr[sampleCount] = (CR_R[sr]! + CR_G[sg]! + CR_B[sb]! + 128) >> 8;
      sampleCount += 1;
    }
    if ((s & 3) === 3 || s === sampleFrameCount - 1) {
      onProgress?.(((s + 1) / sampleFrameCount) * 0.14);
    }
  }

  if (sampleCount === 0) {
    return {
      r: new Uint8Array(256),
      g: new Uint8Array(256),
      b: new Uint8Array(256),
      y: new Int16Array(256),
      cb: new Int16Array(256),
      cr: new Int16Array(256),
      count: 1,
    };
  }

  const boxes: ColorBox[] = [computeBoxStats(samplesY, samplesCb, samplesCr, 0, sampleCount)];
  while (boxes.length < MAX_OPAQUE_COLORS) {
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < boxes.length; i += 1) {
      const box = boxes[i]!;
      if (box.end - box.start >= 2 && box.score > bestScore) {
        bestScore = box.score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    const box = boxes[bestIdx]!;
    const mid = partitionBox(samplesR, samplesG, samplesB, samplesY, samplesCb, samplesCr, box);
    boxes[bestIdx] = computeBoxStats(samplesY, samplesCb, samplesCr, box.start, mid);
    boxes.push(computeBoxStats(samplesY, samplesCb, samplesCr, mid, box.end));
  }

  const count = boxes.length;
  const palR = new Float64Array(count);
  const palG = new Float64Array(count);
  const palB = new Float64Array(count);
  const palY = new Float64Array(count);
  const palCb = new Float64Array(count);
  const palCr = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    const box = boxes[i]!;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    const n = box.end - box.start;
    for (let k = box.start; k < box.end; k += 1) {
      sumR += samplesR[k]!;
      sumG += samplesG[k]!;
      sumB += samplesB[k]!;
    }
    palR[i] = sumR / n;
    palG[i] = sumG / n;
    palB[i] = sumB / n;
    palY[i] = box.meanY;
    palCb[i] = box.meanCb;
    palCr[i] = box.meanCr;
  }

  // Two fast Lloyd k-means passes in chroma-weighted YCbCr tighten cluster centroids.
  const refineStep = Math.max(1, Math.floor(sampleCount / KMEANS_SAMPLE_CAP));
  const accR = new Float64Array(count);
  const accG = new Float64Array(count);
  const accB = new Float64Array(count);
  const accY = new Float64Array(count);
  const accCb = new Float64Array(count);
  const accCr = new Float64Array(count);
  const accN = new Uint32Array(count);

  for (let iter = 0; iter < KMEANS_ITERATIONS; iter += 1) {
    accR.fill(0);
    accG.fill(0);
    accB.fill(0);
    accY.fill(0);
    accCb.fill(0);
    accCr.fill(0);
    accN.fill(0);
    for (let i = iter % refineStep; i < sampleCount; i += refineStep) {
      const sy = samplesY[i]!;
      const scb = samplesCb[i]!;
      const scr = samplesCr[i]!;
      let best = 0;
      let bestDist = Infinity;
      for (let c = 0; c < count; c += 1) {
        const dy = sy - palY[c]!;
        const dcb = scb - palCb[c]!;
        const dcr = scr - palCr[c]!;
        const d = dy * dy + PALETTE_CHROMA_WEIGHT * (dcb * dcb + dcr * dcr);
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
      accR[best]! += samplesR[i]!;
      accG[best]! += samplesG[i]!;
      accB[best]! += samplesB[i]!;
      accY[best]! += sy;
      accCb[best]! += scb;
      accCr[best]! += scr;
      accN[best]! += 1;
    }
    for (let c = 0; c < count; c += 1) {
      const n = accN[c]!;
      if (n > 0) {
        palR[c] = accR[c]! / n;
        palG[c] = accG[c]! / n;
        palB[c] = accB[c]! / n;
        palY[c] = accY[c]! / n;
        palCb[c] = accCb[c]! / n;
        palCr[c] = accCr[c]! / n;
      }
    }
  }

  const r = new Uint8Array(256);
  const g = new Uint8Array(256);
  const b = new Uint8Array(256);
  const y = new Int16Array(256);
  const cb = new Int16Array(256);
  const cr = new Int16Array(256);
  for (let c = 0; c < count; c += 1) {
    const cr8 = Math.min(255, Math.max(0, Math.round(palR[c]!)));
    const cg8 = Math.min(255, Math.max(0, Math.round(palG[c]!)));
    const cb8 = Math.min(255, Math.max(0, Math.round(palB[c]!)));
    r[c] = cr8;
    g[c] = cg8;
    b[c] = cb8;
    y[c] = (Y_R[cr8]! + Y_G[cg8]! + Y_B[cb8]! + 128) >> 8;
    cb[c] = (CB_R[cr8]! + CB_G[cg8]! + CB_B[cb8]! + 128) >> 8;
    cr[c] = (CR_R[cr8]! + CR_G[cg8]! + CR_B[cb8]! + 128) >> 8;
  }
  return { r, g, b, y, cb, cr, count };
}

/**
 * Direct-mapped 7-bit RGB lookup cache (128K entries, ~1 MB) returning a packed
 * 2-color dither pair `c0 | (c1 << 8) | (ratioByte << 16)`. Pair choice separates
 * brightness and chroma with 3× chroma weight (9× squared) and caps chroma spread
 * so dithering blends tone smoothly without planting wrong-hue specks.
 */
function createPairLookup(palY: Int16Array, palCb: Int16Array, palCr: Int16Array, count: number) {
  const neighborCount = Math.min(PAIR_NEIGHBOR_COUNT, count);
  const neighbors = new Uint8Array(count * neighborCount);
  const dists = new Int32Array(count);
  const idxs = new Int32Array(count);

  for (let a = 0; a < count; a += 1) {
    const ya = palY[a]!;
    const cba = palCb[a]!;
    const cra = palCr[a]!;
    for (let b = 0; b < count; b += 1) {
      const dy = ya - palY[b]!;
      const dcb = cba - palCb[b]!;
      const dcr = cra - palCr[b]!;
      dists[b] = dy * dy + CHROMA_WEIGHT * (dcb * dcb + dcr * dcr);
      idxs[b] = b;
    }
    for (let k = 0; k < neighborCount; k += 1) {
      let minIdx = k;
      for (let j = k + 1; j < count; j += 1) {
        if (dists[j]! < dists[minIdx]!) minIdx = j;
      }
      const td = dists[k]!; dists[k] = dists[minIdx]!; dists[minIdx] = td;
      const ti = idxs[k]!; idxs[k] = idxs[minIdx]!; idxs[minIdx] = ti;
      neighbors[a * neighborCount + k] = idxs[k]!;
    }
  }

  const cacheKeys = new Int32Array(PAIR_CACHE_SIZE);
  const cacheVals = new Int32Array(PAIR_CACHE_SIZE);
  cacheKeys.fill(-1);

  return (r: number, g: number, b: number): number => {
    const kr = r >> 1;
    const kg = g >> 1;
    const kb = b >> 1;
    const key = (kr << 14) | (kg << 7) | kb;
    const slot = (Math.imul(key, 2654435761) >>> (32 - PAIR_CACHE_BITS)) & PAIR_CACHE_MASK;
    if (cacheKeys[slot] === key) return cacheVals[slot]!;

    const qr = (kr << 1) + 0.5;
    const qg = (kg << 1) + 0.5;
    const qb = (kb << 1) + 0.5;
    const qy = 0.299 * qr + 0.587 * qg + 0.114 * qb;
    const qcb = -0.168736 * qr - 0.331264 * qg + 0.5 * qb;
    const qcr = 0.5 * qr - 0.418688 * qg - 0.081312 * qb;

    let c0 = 0;
    let bestD0 = Infinity;
    for (let c = 0; c < count; c += 1) {
      const dy = qy - palY[c]!;
      const dcb = qcb - palCb[c]!;
      const dcr = qcr - palCr[c]!;
      const d = dy * dy + CHROMA_WEIGHT * (dcb * dcb + dcr * dcr);
      if (d < bestD0) {
        bestD0 = d;
        c0 = c;
      }
    }

    let bestC1 = c0;
    let bestT = 0;
    let bestScore = bestD0;
    const y0 = palY[c0]!;
    const cb0 = palCb[c0]!;
    const cr0 = palCr[c0]!;
    const ey0 = qy - y0;
    const ecb0 = qcb - cb0;
    const ecr0 = qcr - cr0;
    const c0ChromaSq = ecb0 * ecb0 + ecr0 * ecr0;
    const nBase = c0 * neighborCount;

    for (let k = 1; k < neighborCount; k += 1) {
      const c1 = neighbors[nBase + k]!;
      const dy = palY[c1]! - y0;
      const dcb = palCb[c1]! - cb0;
      const dcr = palCr[c1]! - cr0;
      const segChromaSq = dcb * dcb + dcr * dcr;
      if (segChromaSq > PAIR_MAX_CHROMA_SQ) continue;
      const segLenSq = dy * dy + CHROMA_WEIGHT * segChromaSq;
      if (segLenSq <= 0 || segLenSq > PAIR_MAX_SEG_SQ) continue;
      const c1cb = qcb - palCb[c1]!;
      const c1cr = qcr - palCr[c1]!;
      const c1ChromaSq = c1cb * c1cb + c1cr * c1cr;
      if (c1ChromaSq > c0ChromaSq && c1ChromaSq > PAIR_MAX_CHROMA_SQ) continue;

      const dot = ey0 * dy + CHROMA_WEIGHT * (ecb0 * dcb + ecr0 * dcr);
      if (dot <= 0) continue;
      let t = dot / segLenSq;
      if (t > 0.5) t = 0.5;
      const my = ey0 - t * dy;
      const mcb = ecb0 - t * dcb;
      const mcr = ecr0 - t * dcr;
      const mixErr = my * my + CHROMA_WEIGHT * (mcb * mcb + mcr * mcr);
      // Small visibility penalty keeps solid areas clean and avoids coarse speckling.
      const score = mixErr + 0.08 * t * (1 - t) * segLenSq;
      if (score < bestScore) {
        bestScore = score;
        bestC1 = c1;
        bestT = t;
      }
    }

    let out0 = c0;
    let out1 = bestC1;
    let outT = bestT;
    if (out0 > out1) {
      const tmp = out0;
      out0 = out1;
      out1 = tmp;
      outT = 1 - outT;
    }
    const ratioByte = Math.min(255, Math.max(0, Math.round(outT * 256)));
    const packed = out0 | (out1 << 8) | (ratioByte << 16);
    cacheKeys[slot] = key;
    cacheVals[slot] = packed;
    return packed;
  };
}

/**
 * Screen-space stationary ordered dithering: pixel `(x, y)` depends only on its
 * color and `(x & 7, y & 7)`, so unchanged regions produce identical indices
 * across frames and pack to transparent runs without flicker.
 */
function ditherFrameStationary(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  pairLookup: (r: number, g: number, b: number) => number,
  outIndices: Uint8Array,
): void {
  for (let y = 0; y < height; y += 1) {
    const matrixRow = (y & 7) << 3;
    const rowBase = y * width;
    for (let x = 0; x < width; x += 1) {
      const p = rowBase + x;
      const at = p * 4;
      const packed = pairLookup(rgba[at]!, rgba[at + 1]!, rgba[at + 2]!);
      outIndices[p] = (packed >>> 16) > BAYER8[matrixRow + (x & 7)]!
        ? ((packed >>> 8) & 0xff)
        : (packed & 0xff);
    }
  }
}

class GrowableByteWriter {
  private buf: Uint8Array;
  private pos = 0;

  constructor(initialCapacity: number) {
    this.buf = new Uint8Array(Math.max(1024, initialCapacity));
  }

  get byteLength(): number {
    return this.pos;
  }

  private ensure(extra: number): void {
    if (this.pos + extra <= this.buf.byteLength) return;
    let nextLen = this.buf.byteLength * 2;
    while (nextLen < this.pos + extra) nextLen *= 2;
    const grown = new Uint8Array(nextLen);
    grown.set(this.buf.subarray(0, this.pos));
    this.buf = grown;
  }

  u8(value: number): void {
    this.ensure(1);
    this.buf[this.pos] = value & 0xff;
    this.pos += 1;
  }

  u16LE(value: number): void {
    this.ensure(2);
    this.buf[this.pos] = value & 0xff;
    this.buf[this.pos + 1] = (value >>> 8) & 0xff;
    this.pos += 2;
  }

  bytes(data: Uint8Array): void {
    this.ensure(data.byteLength);
    this.buf.set(data, this.pos);
    this.pos += data.byteLength;
  }

  ascii(text: string): void {
    this.ensure(text.length);
    for (let i = 0; i < text.length; i += 1) {
      this.buf[this.pos + i] = text.charCodeAt(i) & 0xff;
    }
    this.pos += text.length;
  }

  finish(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

/**
 * Compact linked-list trie GIF LZW encoder with contrast-adaptive lossy matching
 * (as `gifsicle --lossy` does): reuses existing dictionary chains when a child
 * symbol matches the target color within the local visual masking budget, and
 * updates `canvasIndices` with the emitted pixels so later delta frames never drift.
 */
class GifLossyLzwEncoder {
  private readonly firstChild = new Int16Array(4096);
  private readonly nextSibling = new Int16Array(4096);
  private readonly symOf = new Uint8Array(4096);
  private readonly block = new Uint8Array(256);

  encodeSingleTransparent(out: GrowableByteWriter): void {
    const minCodeSize = 8;
    out.u8(minCodeSize);
    let bitBuf = 256; // clearCode (9 bits)
    let bitCount = 9;
    bitBuf |= TRANSPARENT_INDEX << bitCount;
    bitCount += 9;
    bitBuf |= 257 << bitCount; // eoiCode (9 bits)
    bitCount += 9;
    let blockLen = 0;
    while (bitCount > 0) {
      this.block[blockLen] = bitBuf & 0xff;
      blockLen += 1;
      bitBuf >>>= 8;
      bitCount -= 8;
    }
    out.u8(blockLen);
    out.bytes(this.block.subarray(0, blockLen));
    out.u8(0);
  }

  encodeSubRect(
    targetRgba: Uint8ClampedArray,
    ditheredIndices: Uint8Array,
    canvasIndices: Uint8Array,
    prevIdealIndices: Uint8Array,
    fullWidth: number,
    minX: number,
    minY: number,
    subW: number,
    subH: number,
    allowTransparent: boolean,
    palY: Int16Array,
    palCb: Int16Array,
    palCr: Int16Array,
    out: GrowableByteWriter,
  ): void {
    const minCodeSize = 8;
    const clearCode = 1 << minCodeSize; // 256
    const eoiCode = clearCode + 1; // 257
    out.u8(minCodeSize);

    const firstChild = this.firstChild;
    const nextSibling = this.nextSibling;
    const symOf = this.symOf;

    let codeSize = minCodeSize + 1; // 9
    let nextCode = eoiCode + 1; // 258
    let bitBuf = 0;
    let bitCount = 0;
    let blockLen = 0;

    const flushBlock = () => {
      if (blockLen === 0) return;
      out.u8(blockLen);
      out.bytes(this.block.subarray(0, blockLen));
      blockLen = 0;
    };

    const emit = (code: number) => {
      bitBuf |= code << bitCount;
      bitCount += codeSize;
      while (bitCount >= 8) {
        this.block[blockLen] = bitBuf & 0xff;
        blockLen += 1;
        if (blockLen === 255) flushBlock();
        bitBuf >>>= 8;
        bitCount -= 8;
      }
    };

    const resetTable = () => {
      firstChild.fill(-1, 0, nextCode);
      nextCode = eoiCode + 1;
      codeSize = minCodeSize + 1;
    };

    firstChild.fill(-1);
    emit(clearCode);

    let errY = 0;
    let errCb = 0;
    let errCr = 0;
    let prefix = -1;

    for (let ry = 0; ry < subH; ry += 1) {
      // Never propagate lossy error across scanlines.
      errY = 0;
      errCb = 0;
      errCr = 0;
      const rowBase = (minY + ry) * fullWidth;
      const firstAt = (rowBase + minX) * 4;
      let lastR = targetRgba[firstAt]!;
      let lastG = targetRgba[firstAt + 1]!;
      let lastB = targetRgba[firstAt + 2]!;

      for (let rx = 0; rx < subW; rx += 1) {
        const p = rowBase + minX + rx;
        const at = p * 4;
        const sr = targetRgba[at]!;
        const sg = targetRgba[at + 1]!;
        const sb = targetRgba[at + 2]!;
        const diffLeft = Math.abs(sr - lastR) + Math.abs(sg - lastG) + Math.abs(sb - lastB);
        lastR = sr;
        lastG = sg;
        lastB = sb;
        // Take the smoother side across horizontal edges so the first flat pixel after a
        // sharp hair-to-skin boundary is treated as smooth and never inherits hair error.
        let localDiff = diffLeft;
        if (rx + 1 < subW) {
          const nextAt = at + 4;
          const diffRight = Math.abs(sr - targetRgba[nextAt]!)
            + Math.abs(sg - targetRgba[nextAt + 1]!)
            + Math.abs(sb - targetRgba[nextAt + 2]!);
          if (rx === 0 || diffRight < localDiff) localDiff = diffRight;
        }
        if (diffLeft > 24) {
          errY = 0;
          errCb = 0;
          errCr = 0;
        }
        const maxErrSq = localDiff <= 6 ? LOSSY_SMOOTH_SQ : localDiff <= 22 ? LOSSY_MEDIUM_SQ : LOSSY_HIGH_SQ;
        const maxChromaSq = localDiff <= 6
          ? LOSSY_SMOOTH_CHROMA_SQ
          : localDiff <= 22
            ? LOSSY_MEDIUM_CHROMA_SQ
            : LOSSY_HIGH_CHROMA_SQ;

        const idealIdx = ditheredIndices[p]!;
        const prevIdx = canvasIndices[p]!;
        const exactSym = allowTransparent && idealIdx === prevIdx ? TRANSPARENT_INDEX : idealIdx;

        if (prefix < 0) {
          prefix = exactSym;
          if (exactSym !== TRANSPARENT_INDEX) {
            canvasIndices[p] = exactSym;
            prevIdealIndices[p] = idealIdx;
          }
          continue;
        }

        let child = firstChild[prefix]!;
        let matchedExact = -1;
        let bestChild = -1;
        let bestErr = Math.max(maxErrSq, LOSSY_TRANS_SQ);
        let bestY = 0;
        let bestCb = 0;
        let bestCr = 0;
        let bestSym = -1;
        const sy = (Y_R[sr]! + Y_G[sg]! + Y_B[sb]! + 128) >> 8;
        const scb = (CB_R[sr]! + CB_G[sg]! + CB_B[sb]! + 128) >> 8;
        const scr = (CR_R[sr]! + CR_G[sg]! + CR_B[sb]! + 128) >> 8;
        const ty = sy + errY;
        const tcb = scb + errCb;
        const tcr = scr + errCr;
        let scanned = 0;

        while (child >= 0) {
          const sym = symOf[child]!;
          if (sym === exactSym) {
            matchedExact = child;
            break;
          }
          // Never overwrite an unchanged transparent pixel with a different opaque lossy symbol.
          if (exactSym !== TRANSPARENT_INDEX && scanned < LOSSY_CHILD_SCAN_CAP) {
            scanned += 1;
            const effIdx = sym === TRANSPARENT_INDEX ? (allowTransparent ? prevIdx : -1) : sym;
            if (effIdx >= 0) {
              const cy = palY[effIdx]!;
              const ccb = palCb[effIdx]!;
              const ccr = palCr[effIdx]!;
              // Always bound chroma against the true source pixel so diffused error never pulls hue off.
              const scbDiff = scb - ccb;
              const scrDiff = scr - ccr;
              const symChromaLimit = sym === TRANSPARENT_INDEX ? LOSSY_TRANS_CHROMA_SQ : maxChromaSq;
              if (scbDiff * scbDiff + scrDiff * scrDiff <= symChromaLimit) {
                const dy = ty - cy;
                const dcb = tcb - ccb;
                const dcr = tcr - ccr;
                const d = dy * dy + CHROMA_WEIGHT * (dcb * dcb + dcr * dcr);
                const symLimit = sym === TRANSPARENT_INDEX ? LOSSY_TRANS_SQ : maxErrSq;
                if (d < symLimit && d < bestErr) {
                  bestErr = d;
                  bestChild = child;
                  bestY = cy;
                  bestCb = ccb;
                  bestCr = ccr;
                  bestSym = sym;
                }
              }
            }
          }
          child = nextSibling[child]!;
        }

        if (matchedExact >= 0) {
          prefix = matchedExact;
          if (exactSym !== TRANSPARENT_INDEX) {
            canvasIndices[p] = exactSym;
            prevIdealIndices[p] = idealIdx;
          }
          errY *= 0.5;
          errCb *= 0.5;
          errCr *= 0.5;
          continue;
        }

        if (bestChild >= 0) {
          prefix = bestChild;
          if (bestSym !== TRANSPARENT_INDEX) {
            canvasIndices[p] = bestSym;
            prevIdealIndices[p] = idealIdx;
          }
          errY = Math.max(-LOSSY_Y_CLAMP, Math.min(LOSSY_Y_CLAMP, (ty - bestY) * LOSSY_Y_DAMPING));
          errCb = Math.max(-LOSSY_C_CLAMP, Math.min(LOSSY_C_CLAMP, (tcb - bestCb) * LOSSY_C_DAMPING));
          errCr = Math.max(-LOSSY_C_CLAMP, Math.min(LOSSY_C_CLAMP, (tcr - bestCr) * LOSSY_C_DAMPING));
          continue;
        }

        emit(prefix);
        if (nextCode < 4096) {
          symOf[nextCode] = exactSym;
          nextSibling[nextCode] = firstChild[prefix]!;
          firstChild[prefix] = nextCode;
          nextCode += 1;
          if (nextCode > (1 << codeSize) && codeSize < 12) {
            codeSize += 1;
          }
        } else {
          emit(clearCode);
          resetTable();
        }
        prefix = exactSym;
        if (exactSym !== TRANSPARENT_INDEX) {
          canvasIndices[p] = exactSym;
          prevIdealIndices[p] = idealIdx;
        }
        errY = 0;
        errCb = 0;
        errCr = 0;
      }
    }

    if (prefix >= 0) emit(prefix);
    emit(eoiCode);
    if (bitCount > 0) {
      this.block[blockLen] = bitBuf & 0xff;
      blockLen += 1;
    }
    flushBlock();
    out.u8(0); // block terminator
  }
}

/**
 * Encodes a compact, seamless looping GIF89a in two streaming passes: builds a
 * single 255-color global palette, applies screen-space stationary Bayer-pair
 * dithering with sub-JND temporal stability, crops each delta frame to its
 * changed bounding box, and packs with contrast-adaptive lossy LZW.
 */
export function writeGifStream(options: GifStreamEncodeOptions): Uint8Array {
  const steps = gifSteps(options);
  let step = steps.next();
  while (!step.done) step = steps.next(options.renderFrame(step.value));
  return step.value;
}

/** The same GIF for a caller whose frames arrive later, such as a film that loads one photo ahead. */
export async function writeGifStreamAsync(
  options: Omit<GifStreamEncodeOptions, 'renderFrame'> & { readonly renderFrame: (index: number) => Promise<Uint8ClampedArray> },
): Promise<Uint8Array> {
  const steps = gifSteps(options);
  let step = steps.next();
  while (!step.done) step = steps.next(await options.renderFrame(step.value));
  return step.value;
}

/** Asks for each frame by its number and takes its pixels back. */
function* gifSteps(
  options: Omit<GifStreamEncodeOptions, 'renderFrame'>,
): Generator<number, Uint8Array, Uint8ClampedArray> {
  const { width, height, frameCount, delayCs, frameDelaysCs, onProgress, onEstimateBytes } = options;
  if (width < 1 || height < 1 || frameCount < 1) {
    throw new Error('Cannot write a GIF with empty dimensions or zero frames.');
  }
  const pixelCount = width * height;

  const palette = yield* buildGlobalPaletteStream(frameCount, pixelCount, onProgress);
  const pairLookup = createPairLookup(palette.y, palette.cb, palette.cr, palette.count);
  onProgress?.(0.2);

  const out = new GrowableByteWriter(Math.min(6_000_000, pixelCount * Math.max(1, frameCount / 6)));
  // Header + Logical Screen Descriptor (Global Color Table = 256 entries, 8-bit color resolution).
  out.ascii('GIF89a');
  out.u16LE(width);
  out.u16LE(height);
  out.u8(0xf7); // GCT flag=1, color res=7, sort=0, size=7 (2^(7+1)=256)
  out.u8(0); // background color index
  out.u8(0); // pixel aspect ratio

  // Global Color Table (256 × 3 bytes).
  for (let i = 0; i < 256; i += 1) {
    out.u8(palette.r[i]!);
    out.u8(palette.g[i]!);
    out.u8(palette.b[i]!);
  }

  // NETSCAPE2.0 infinite-loop Application Extension.
  out.u8(0x21);
  out.u8(0xff);
  out.u8(0x0b);
  out.ascii('NETSCAPE2.0');
  out.u8(0x03);
  out.u8(0x01);
  out.u16LE(0); // loop forever
  out.u8(0x00);

  const lzw = new GifLossyLzwEncoder();
  const currIndices = new Uint8Array(pixelCount);
  const prevIdealIndices = new Uint8Array(pixelCount);
  const canvasIndices = new Uint8Array(pixelCount);
  const palY = palette.y;
  const palCb = palette.cb;
  const palCr = palette.cr;

  const estimateProbeFrame = frameCount >= 8 ? Math.min(frameCount - 2, Math.max(5, Math.floor(frameCount * 0.38))) : -1;
  const estimateMidFrame = frameCount >= 16 ? Math.floor(frameCount * 0.62) : -1;
  let frame0EndBytes = 0;

  for (let f = 0; f < frameCount; f += 1) {
    const rgba = yield f;
    const frameDelay = Math.max(2, Math.round(frameDelaysCs?.[f] ?? delayCs));
    ditherFrameStationary(rgba, width, height, pairLookup, currIndices);

    if (f === 0) {
      prevIdealIndices.set(currIndices);
      // Frame 0 draws the full canvas; disposal = 1 (do not dispose).
      out.u8(0x21);
      out.u8(0xf9);
      out.u8(0x04);
      out.u8(0x04); // disposal 1, no transparency
      out.u16LE(frameDelay);
      out.u8(0);
      out.u8(0);

      out.u8(0x2c);
      out.u16LE(0);
      out.u16LE(0);
      out.u16LE(width);
      out.u16LE(height);
      out.u8(0x00);
      lzw.encodeSubRect(
        rgba, currIndices, canvasIndices, prevIdealIndices, width, 0, 0, width, height, false, palY, palCb, palCr, out,
      );
      frame0EndBytes = out.byteLength;
    } else {
      // Unchanged stationary-dither pixels stay locked to what is already on the canvas (zero flicker);
      // changed pixels keep the on-canvas color when within sub-JND YCbCr tolerance. `prevIdealIndices` is
      // only advanced when an opaque pixel is actually emitted in `encodeSubRect` (or already on canvas),
      // so a transparent lossy substitution can never lock a stale pixel across subsequent hold frames.
      for (let p = 0; p < pixelCount; p += 1) {
        const ideal = currIndices[p]!;
        const prev = canvasIndices[p]!;
        if (ideal === prevIdealIndices[p]) {
          currIndices[p] = prev;
        } else if (ideal !== prev) {
          const at = p * 4;
          const sr = rgba[at]!;
          const sg = rgba[at + 1]!;
          const sb = rgba[at + 2]!;
          const dy = ((Y_R[sr]! + Y_G[sg]! + Y_B[sb]! + 128) >> 8) - palY[prev]!;
          const dcb = ((CB_R[sr]! + CB_G[sg]! + CB_B[sb]! + 128) >> 8) - palCb[prev]!;
          const dcr = ((CR_R[sr]! + CR_G[sg]! + CR_B[sb]! + 128) >> 8) - palCr[prev]!;
          if (dy * dy + CHROMA_WEIGHT * (dcb * dcb + dcr * dcr) <= TEMPORAL_TOL_SQ) {
            currIndices[p] = prev;
          }
        } else {
          prevIdealIndices[p] = ideal;
        }
      }

      let minX = width;
      let minY = height;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < height; y += 1) {
        const row = y * width;
        for (let x = 0; x < width; x += 1) {
          const p = row + x;
          if (currIndices[p] !== canvasIndices[p]) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      // Graphic Control Extension: disposal = 1 (do not dispose) + transparent delta index 255.
      out.u8(0x21);
      out.u8(0xf9);
      out.u8(0x04);
      out.u8(0x05); // disposal 1 + transparency flag
      out.u16LE(frameDelay);
      out.u8(TRANSPARENT_INDEX);
      out.u8(0);

      if (maxX < minX) {
        // Identical frame: emit a 1×1 transparent pixel to preserve exact timing.
        out.u8(0x2c);
        out.u16LE(0);
        out.u16LE(0);
        out.u16LE(1);
        out.u16LE(1);
        out.u8(0x00);
        lzw.encodeSingleTransparent(out);
      } else {
        const subW = maxX - minX + 1;
        const subH = maxY - minY + 1;
        out.u8(0x2c);
        out.u16LE(minX);
        out.u16LE(minY);
        out.u16LE(subW);
        out.u16LE(subH);
        out.u8(0x00);
        lzw.encodeSubRect(
          rgba, currIndices, canvasIndices, prevIdealIndices, width, minX, minY, subW, subH, true, palY, palCb, palCr, out,
        );
      }

      if (onEstimateBytes && (f === estimateProbeFrame || f === estimateMidFrame)) {
        const deltaBytesSoFar = out.byteLength - frame0EndBytes;
        const estimatedTotal = Math.round(frame0EndBytes + (deltaBytesSoFar / f) * (frameCount - 1) + 1);
        onEstimateBytes(estimatedTotal);
      }
    }

    onProgress?.(0.2 + ((f + 1) / frameCount) * 0.8);
  }

  out.u8(0x3b); // GIF trailer
  return out.finish();
}
