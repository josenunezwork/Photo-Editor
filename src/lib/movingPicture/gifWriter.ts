export interface GifStreamEncodeOptions {
  readonly width: number;
  readonly height: number;
  readonly frameCount: number;
  /** Returns RGBA bytes (`width * height * 4`) for frame `index`; the buffer may be reused across calls. */
  readonly renderFrame: (index: number) => Uint8ClampedArray;
  /** How long each frame stays, in whole hundredths of a second: a GIF knows nothing finer. */
  readonly delayCs: number;
  /** From 0 to 1, over both passes. */
  readonly onProgress?: (fraction: number) => void;
}

export interface GifAsyncStreamEncodeOptions {
  readonly width: number;
  readonly height: number;
  readonly frameCount: number;
  /** Asynchronously produces RGBA bytes (`width * height * 4`) for frame `index`, enabling one-photo-ahead streaming. */
  readonly renderFrame: (index: number) => Promise<Uint8ClampedArray>;
  readonly delayCs: number;
  readonly onProgress?: (fraction: number) => void;
}

/** 255 opaque colors + index 255 reserved for unchanged-pixel delta transparency. */
const MAX_OPAQUE_COLORS = 255;
const TRANSPARENT_INDEX = 255;
const MAX_PALETTE_SAMPLES = 36_000;
const KMEANS_SAMPLE_CAP = 14_000;
const KMEANS_ITERATIONS = 2;

// Perceptual RGB weights (redmean-like) favor luminance/green and sky-blue smoothness.
const WEIGHT_R = 2;
const WEIGHT_G = 4;
const WEIGHT_B = 3;

const DIFFUSION_STRENGTH = 0.85;
const MAX_DIFFUSION_ERROR = 48;

interface ColorBox {
  start: number;
  end: number;
  meanR: number;
  meanG: number;
  meanB: number;
  varR: number;
  varG: number;
  varB: number;
  score: number;
}

function computeBoxStats(
  samplesR: Uint8Array,
  samplesG: Uint8Array,
  samplesB: Uint8Array,
  start: number,
  end: number,
): ColorBox {
  const count = end - start;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (let i = start; i < end; i += 1) {
    sumR += samplesR[i]!;
    sumG += samplesG[i]!;
    sumB += samplesB[i]!;
  }
  const meanR = sumR / count;
  const meanG = sumG / count;
  const meanB = sumB / count;
  let varR = 0;
  let varG = 0;
  let varB = 0;
  for (let i = start; i < end; i += 1) {
    const dr = samplesR[i]! - meanR;
    const dg = samplesG[i]! - meanG;
    const db = samplesB[i]! - meanB;
    varR += dr * dr;
    varG += dg * dg;
    varB += db * db;
  }
  const score = WEIGHT_R * varR + WEIGHT_G * varG + WEIGHT_B * varB;
  return { start, end, meanR, meanG, meanB, varR, varG, varB, score };
}

function partitionBox(
  samplesR: Uint8Array,
  samplesG: Uint8Array,
  samplesB: Uint8Array,
  box: ColorBox,
): number {
  const wr = WEIGHT_R * box.varR;
  const wg = WEIGHT_G * box.varG;
  const wb = WEIGHT_B * box.varB;
  const channel = wg >= wr && wg >= wb ? samplesG : wb >= wr ? samplesB : samplesR;
  const pivot = wg >= wr && wg >= wb ? box.meanG : wb >= wr ? box.meanB : box.meanR;

  let lo = box.start;
  let hi = box.end - 1;
  while (lo <= hi) {
    while (lo <= hi && channel[lo]! <= pivot) lo += 1;
    while (lo <= hi && channel[hi]! > pivot) hi -= 1;
    if (lo < hi) {
      const tr = samplesR[lo]!; samplesR[lo] = samplesR[hi]!; samplesR[hi] = tr;
      const tg = samplesG[lo]!; samplesG[lo] = samplesG[hi]!; samplesG[hi] = tg;
      const tb = samplesB[lo]!; samplesB[lo] = samplesB[hi]!; samplesB[hi] = tb;
      lo += 1;
      hi -= 1;
    }
  }
  if (lo <= box.start || lo >= box.end) {
    return (box.start + box.end) >> 1;
  }
  return lo;
}

function quantizeSamplesToPalette(
  samplesR: Uint8Array,
  samplesG: Uint8Array,
  samplesB: Uint8Array,
  sampleCount: number,
): { readonly r: Uint8Array; readonly g: Uint8Array; readonly b: Uint8Array; readonly count: number } {
  if (sampleCount === 0) {
    const r = new Uint8Array(256);
    const g = new Uint8Array(256);
    const b = new Uint8Array(256);
    return { r, g, b, count: 1 };
  }

  const boxes: ColorBox[] = [computeBoxStats(samplesR, samplesG, samplesB, 0, sampleCount)];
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
    const mid = partitionBox(samplesR, samplesG, samplesB, box);
    boxes[bestIdx] = computeBoxStats(samplesR, samplesG, samplesB, box.start, mid);
    boxes.push(computeBoxStats(samplesR, samplesG, samplesB, mid, box.end));
  }

  const count = boxes.length;
  const palR = new Float64Array(count);
  const palG = new Float64Array(count);
  const palB = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    palR[i] = boxes[i]!.meanR;
    palG[i] = boxes[i]!.meanG;
    palB[i] = boxes[i]!.meanB;
  }

  // Two fast Lloyd k-means passes tighten cluster centroids across smooth gradients.
  const refineStep = Math.max(1, Math.floor(sampleCount / KMEANS_SAMPLE_CAP));
  const accR = new Float64Array(count);
  const accG = new Float64Array(count);
  const accB = new Float64Array(count);
  const accN = new Uint32Array(count);

  for (let iter = 0; iter < KMEANS_ITERATIONS; iter += 1) {
    accR.fill(0);
    accG.fill(0);
    accB.fill(0);
    accN.fill(0);
    for (let i = iter % refineStep; i < sampleCount; i += refineStep) {
      const sr = samplesR[i]!;
      const sg = samplesG[i]!;
      const sb = samplesB[i]!;
      let best = 0;
      let bestDist = Infinity;
      for (let c = 0; c < count; c += 1) {
        const dr = sr - palR[c]!;
        const dg = sg - palG[c]!;
        const db = sb - palB[c]!;
        const d = WEIGHT_R * dr * dr + WEIGHT_G * dg * dg + WEIGHT_B * db * db;
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
      accR[best]! += sr;
      accG[best]! += sg;
      accB[best]! += sb;
      accN[best]! += 1;
    }
    for (let c = 0; c < count; c += 1) {
      const n = accN[c]!;
      if (n > 0) {
        palR[c] = accR[c]! / n;
        palG[c] = accG[c]! / n;
        palB[c] = accB[c]! / n;
      }
    }
  }

  const r = new Uint8Array(256);
  const g = new Uint8Array(256);
  const b = new Uint8Array(256);
  for (let c = 0; c < count; c += 1) {
    r[c] = Math.min(255, Math.max(0, Math.round(palR[c]!)));
    g[c] = Math.min(255, Math.max(0, Math.round(palG[c]!)));
    b[c] = Math.min(255, Math.max(0, Math.round(palB[c]!)));
  }
  return { r, g, b, count };
}

/**
 * Builds a single 255-color global palette sampled across EVERY frame at full
 * 8-bit RGB precision via variance-minimizing binary split + Lloyd refinement,
 * streaming one rendered frame at a time so peak RAM stays tiny (~108 KB of samples).
 */
function buildGlobalPaletteStream(
  frameCount: number,
  renderFrame: (index: number) => Uint8ClampedArray,
  pixelCount: number,
  onProgress?: (fraction: number) => void,
): { readonly r: Uint8Array; readonly g: Uint8Array; readonly b: Uint8Array; readonly count: number } {
  const targetPerFrame = Math.max(128, Math.min(pixelCount, Math.floor(MAX_PALETTE_SAMPLES / frameCount)));
  const stride = Math.max(1, Math.floor(pixelCount / targetPerFrame));
  const estimatedSamples = Math.min(MAX_PALETTE_SAMPLES + frameCount * 2, frameCount * Math.ceil(pixelCount / stride));

  const samplesR = new Uint8Array(estimatedSamples);
  const samplesG = new Uint8Array(estimatedSamples);
  const samplesB = new Uint8Array(estimatedSamples);
  let sampleCount = 0;

  for (let f = 0; f < frameCount; f += 1) {
    const rgba = renderFrame(f);
    // Offset starting phase across frames so every spatial band is covered evenly.
    const offset = stride > 1 ? (f * 997) % stride : 0;
    for (let p = offset; p < pixelCount && sampleCount < estimatedSamples; p += stride) {
      const at = p * 4;
      samplesR[sampleCount] = rgba[at]!;
      samplesG[sampleCount] = rgba[at + 1]!;
      samplesB[sampleCount] = rgba[at + 2]!;
      sampleCount += 1;
    }
    if ((f & 7) === 7 || f === frameCount - 1) {
      onProgress?.(((f + 1) / frameCount) * 0.15);
    }
  }

  return quantizeSamplesToPalette(samplesR, samplesG, samplesB, sampleCount);
}

async function buildGlobalPaletteStreamAsync(
  frameCount: number,
  renderFrame: (index: number) => Promise<Uint8ClampedArray>,
  pixelCount: number,
  onProgress?: (fraction: number) => void,
): Promise<{ readonly r: Uint8Array; readonly g: Uint8Array; readonly b: Uint8Array; readonly count: number }> {
  const targetPerFrame = Math.max(128, Math.min(pixelCount, Math.floor(MAX_PALETTE_SAMPLES / frameCount)));
  const stride = Math.max(1, Math.floor(pixelCount / targetPerFrame));
  const estimatedSamples = Math.min(MAX_PALETTE_SAMPLES + frameCount * 2, frameCount * Math.ceil(pixelCount / stride));

  const samplesR = new Uint8Array(estimatedSamples);
  const samplesG = new Uint8Array(estimatedSamples);
  const samplesB = new Uint8Array(estimatedSamples);
  let sampleCount = 0;

  for (let f = 0; f < frameCount; f += 1) {
    const rgba = await renderFrame(f);
    const offset = stride > 1 ? (f * 997) % stride : 0;
    for (let p = offset; p < pixelCount && sampleCount < estimatedSamples; p += stride) {
      const at = p * 4;
      samplesR[sampleCount] = rgba[at]!;
      samplesG[sampleCount] = rgba[at + 1]!;
      samplesB[sampleCount] = rgba[at + 2]!;
      sampleCount += 1;
    }
    if ((f & 7) === 7 || f === frameCount - 1) {
      onProgress?.(((f + 1) / frameCount) * 0.15);
    }
  }

  return quantizeSamplesToPalette(samplesR, samplesG, samplesB, sampleCount);
}

/**
 * Lazy 7-bit RGB lookup table (128³ bins, 2-unit step) for O(1) nearest-color
 * lookups during dithering while preserving fine sky-gradient steps.
 */
function createPaletteLookup(palR: Uint8Array, palG: Uint8Array, palB: Uint8Array, count: number) {
  const lut = new Int16Array(128 * 128 * 128);
  lut.fill(-1);

  return (r: number, g: number, b: number): number => {
    const cr = r < 0 ? 0 : r > 255 ? 255 : r | 0;
    const cg = g < 0 ? 0 : g > 255 ? 255 : g | 0;
    const cb = b < 0 ? 0 : b > 255 ? 255 : b | 0;
    const kr = cr >> 1;
    const kg = cg >> 1;
    const kb = cb >> 1;
    const key = (kr << 14) | (kg << 7) | kb;
    const cached = lut[key]!;
    if (cached >= 0) return cached;

    const qr = (kr << 1) + 0.5;
    const qg = (kg << 1) + 0.5;
    const qb = (kb << 1) + 0.5;
    let best = 0;
    let bestDist = Infinity;
    for (let c = 0; c < count; c += 1) {
      const dr = qr - palR[c]!;
      const dg = qg - palG[c]!;
      const db = qb - palB[c]!;
      const d = WEIGHT_R * dr * dr + WEIGHT_G * dg * dg + WEIGHT_B * db * db;
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    lut[key] = best;
    return best;
  };
}

/**
 * Serpentine Floyd-Steinberg dithering with clamped diffusion: eliminates sky
 * banding and diagonal worm artifacts while keeping sharp edges clean.
 */
function ditherFrameSerpentine(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  palR: Uint8Array,
  palG: Uint8Array,
  palB: Uint8Array,
  lookup: (r: number, g: number, b: number) => number,
  outIndices: Uint8Array,
  errCur: Float32Array,
  errNext: Float32Array,
): void {
  const rowStride = (width + 2) * 3;
  errCur.fill(0, 0, rowStride);

  for (let y = 0; y < height; y += 1) {
    errNext.fill(0, 0, rowStride);
    const reverse = (y & 1) === 1;
    const startX = reverse ? width - 1 : 0;
    const endX = reverse ? -1 : width;
    const stepX = reverse ? -1 : 1;
    const rowBase = y * width;

    for (let x = startX; x !== endX; x += stepX) {
      const p = rowBase + x;
      const at = p * 4;
      const eAt = (x + 1) * 3;

      const rr = rgba[at]! + errCur[eAt]!;
      const gg = rgba[at + 1]! + errCur[eAt + 1]!;
      const bb = rgba[at + 2]! + errCur[eAt + 2]!;

      const idx = lookup(rr, gg, bb);
      outIndices[p] = idx;

      let er = (rr - palR[idx]!) * DIFFUSION_STRENGTH;
      let eg = (gg - palG[idx]!) * DIFFUSION_STRENGTH;
      let eb = (bb - palB[idx]!) * DIFFUSION_STRENGTH;
      if (er > MAX_DIFFUSION_ERROR) er = MAX_DIFFUSION_ERROR;
      else if (er < -MAX_DIFFUSION_ERROR) er = -MAX_DIFFUSION_ERROR;
      if (eg > MAX_DIFFUSION_ERROR) eg = MAX_DIFFUSION_ERROR;
      else if (eg < -MAX_DIFFUSION_ERROR) eg = -MAX_DIFFUSION_ERROR;
      if (eb > MAX_DIFFUSION_ERROR) eb = MAX_DIFFUSION_ERROR;
      else if (eb < -MAX_DIFFUSION_ERROR) eb = -MAX_DIFFUSION_ERROR;

      const fwd = (x + 1 + stepX) * 3;
      const bwd = (x + 1 - stepX) * 3;
      // 7/16 forward on current row
      errCur[fwd]! += er * 0.4375;
      errCur[fwd + 1]! += eg * 0.4375;
      errCur[fwd + 2]! += eb * 0.4375;
      // 3/16 down-back, 5/16 down, 1/16 down-forward on next row
      errNext[bwd]! += er * 0.1875;
      errNext[bwd + 1]! += eg * 0.1875;
      errNext[bwd + 2]! += eb * 0.1875;
      errNext[eAt]! += er * 0.3125;
      errNext[eAt + 1]! += eg * 0.3125;
      errNext[eAt + 2]! += eb * 0.3125;
      errNext[fwd]! += er * 0.0625;
      errNext[fwd + 1]! += eg * 0.0625;
      errNext[fwd + 2]! += eb * 0.0625;
    }

    // Swap error rows for the next scanline.
    const tmp = errCur;
    errCur = errNext;
    errNext = tmp;
  }
}

class GrowableByteWriter {
  private buf: Uint8Array;
  private pos = 0;

  constructor(initialCapacity: number) {
    this.buf = new Uint8Array(Math.max(1024, initialCapacity));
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

/** Fast flat-table GIF LZW encoder (minCodeSize = 8, 12-bit max, 255-byte sub-blocks). */
class GifLzwEncoder {
  private readonly tableMask = 8191;
  private readonly keys = new Int32Array(8192);
  private readonly vals = new Int16Array(8192);
  private readonly gens = new Int32Array(8192);
  private readonly block = new Uint8Array(256);
  private generation = 1;

  encode(indices: Uint8Array, length: number, out: GrowableByteWriter): void {
    const minCodeSize = 8;
    const clearCode = 1 << minCodeSize; // 256
    const eoiCode = clearCode + 1; // 257
    out.u8(minCodeSize);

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
      this.generation += 1;
      if (this.generation > 0x3fff_ffff) {
        this.gens.fill(0);
        this.generation = 1;
      }
      nextCode = eoiCode + 1;
      codeSize = minCodeSize + 1;
    };

    resetTable();
    emit(clearCode);

    if (length > 0) {
      let prefix = indices[0]!;
      const keys = this.keys;
      const vals = this.vals;
      const gens = this.gens;
      const mask = this.tableMask;

      for (let i = 1; i < length; i += 1) {
        const sym = indices[i]!;
        const pair = (prefix << 8) | sym;
        const gen = this.generation;
        let slot = ((pair * 2654435761) >>> 19) & mask;
        let found = -1;
        while (gens[slot] === gen) {
          if (keys[slot] === pair) {
            found = vals[slot]!;
            break;
          }
          slot = (slot + 1) & mask;
        }

        if (found >= 0) {
          prefix = found;
        } else {
          emit(prefix);
          if (nextCode < 4096) {
            gens[slot] = gen;
            keys[slot] = pair;
            vals[slot] = nextCode;
            nextCode += 1;
            if (nextCode > (1 << codeSize) && codeSize < 12) {
              codeSize += 1;
            }
          } else {
            emit(clearCode);
            resetTable();
          }
          prefix = sym;
        }
      }
      emit(prefix);
    }

    emit(eoiCode);
    if (bitCount > 0) {
      this.block[blockLen] = bitBuf & 0xff;
      blockLen += 1;
    }
    flushBlock();
    out.u8(0); // block terminator
  }
}

function createGifFrameWriter(
  width: number,
  height: number,
  frameCount: number,
  delayCs: number,
  palette: { readonly r: Uint8Array; readonly g: Uint8Array; readonly b: Uint8Array; readonly count: number },
) {
  const pixelCount = width * height;
  const lookup = createPaletteLookup(palette.r, palette.g, palette.b, palette.count);
  const out = new GrowableByteWriter(Math.min(8_000_000, pixelCount * Math.max(1, frameCount / 4)));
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

  const lzw = new GifLzwEncoder();
  const currIndices = new Uint8Array(pixelCount);
  const prevIndices = new Uint8Array(pixelCount);
  const subIndices = new Uint8Array(pixelCount);
  const errA = new Float32Array((width + 2) * 3);
  const errB = new Float32Array((width + 2) * 3);

  return {
    appendFrame(f: number, rgba: Uint8ClampedArray): void {
      ditherFrameSerpentine(
        rgba,
        width,
        height,
        palette.r,
        palette.g,
        palette.b,
        lookup,
        currIndices,
        errA,
        errB,
      );

      if (f === 0) {
        // Frame 0 draws the full canvas; disposal = 1 (do not dispose).
        out.u8(0x21);
        out.u8(0xf9);
        out.u8(0x04);
        out.u8(0x04); // disposal 1, no transparency
        out.u16LE(delayCs);
        out.u8(0);
        out.u8(0);

        out.u8(0x2c);
        out.u16LE(0);
        out.u16LE(0);
        out.u16LE(width);
        out.u16LE(height);
        out.u8(0x00);
        lzw.encode(currIndices, pixelCount, out);
        prevIndices.set(currIndices);
      } else {
        let minX = width;
        let minY = height;
        let maxX = -1;
        let maxY = -1;
        for (let y = 0; y < height; y += 1) {
          const row = y * width;
          for (let x = 0; x < width; x += 1) {
            const p = row + x;
            if (currIndices[p] !== prevIndices[p]) {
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
        out.u16LE(delayCs);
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
          subIndices[0] = TRANSPARENT_INDEX;
          lzw.encode(subIndices, 1, out);
        } else {
          const subW = maxX - minX + 1;
          const subH = maxY - minY + 1;
          let dst = 0;
          for (let y = minY; y <= maxY; y += 1) {
            const row = y * width;
            for (let x = minX; x <= maxX; x += 1) {
              const p = row + x;
              const nextVal = currIndices[p]!;
              if (nextVal === prevIndices[p]) {
                subIndices[dst] = TRANSPARENT_INDEX;
              } else {
                subIndices[dst] = nextVal;
                prevIndices[p] = nextVal;
              }
              dst += 1;
            }
          }
          out.u8(0x2c);
          out.u16LE(minX);
          out.u16LE(minY);
          out.u16LE(subW);
          out.u16LE(subH);
          out.u8(0x00);
          lzw.encode(subIndices, subW * subH, out);
        }
      }
    },
    finish(): Uint8Array {
      out.u8(0x3b); // GIF trailer
      return out.finish();
    },
  };
}

/**
 * Encodes a seamless looping GIF89a in two streaming passes (sample every frame
 * for a single 255-color global palette, then render/dither/LZW one frame at a
 * time) so even 8 s 800×800 GIFs keep peak RAM to a few megabytes.
 */
export function writeGifStream(options: GifStreamEncodeOptions): Uint8Array {
  const { width, height, frameCount, renderFrame, delayCs, onProgress } = options;
  if (width < 1 || height < 1 || frameCount < 1) {
    throw new Error('Cannot write a GIF with empty dimensions or zero frames.');
  }
  const pixelCount = width * height;
  const palette = buildGlobalPaletteStream(frameCount, renderFrame, pixelCount, onProgress);
  onProgress?.(0.22);

  const writer = createGifFrameWriter(width, height, frameCount, delayCs, palette);
  for (let f = 0; f < frameCount; f += 1) {
    writer.appendFrame(f, renderFrame(f));
    onProgress?.(0.22 + ((f + 1) / frameCount) * 0.78);
  }
  return writer.finish();
}

/** Async twin of `writeGifStream` for multi-photo films streaming one photo ahead from the host. */
export async function writeGifStreamAsync(options: GifAsyncStreamEncodeOptions): Promise<Uint8Array> {
  const { width, height, frameCount, renderFrame, delayCs, onProgress } = options;
  if (width < 1 || height < 1 || frameCount < 1) {
    throw new Error('Cannot write a GIF with empty dimensions or zero frames.');
  }
  const pixelCount = width * height;
  const palette = await buildGlobalPaletteStreamAsync(frameCount, renderFrame, pixelCount, onProgress);
  onProgress?.(0.22);

  const writer = createGifFrameWriter(width, height, frameCount, delayCs, palette);
  for (let f = 0; f < frameCount; f += 1) {
    writer.appendFrame(f, await renderFrame(f));
    onProgress?.(0.22 + ((f + 1) / frameCount) * 0.78);
  }
  return writer.finish();
}
