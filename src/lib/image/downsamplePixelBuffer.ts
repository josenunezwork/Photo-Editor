import type { PixelBuffer } from '@/lib/export/exportFormats';

export function fittedDimensionsForEdge(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const safeEdge = Math.max(1, Math.floor(maxEdge));
  const scale = Math.min(1, safeEdge / width, safeEdge / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Downsamples a packed straight-alpha RGBA8 buffer to fit within `maxEdge` on
 * its longer side without upscaling smaller inputs. RGB samples are weighted by
 * alpha so transparent pixels never darken semi-transparent or opaque edges.
 */
export function downsamplePixelBuffer(source: PixelBuffer, maxEdge: number): PixelBuffer {
  const target = fittedDimensionsForEdge(source.width, source.height, maxEdge);
  if (target.width === source.width && target.height === source.height) {
    return { width: source.width, height: source.height, data: source.data.slice() };
  }
  const dstW = target.width;
  const dstH = target.height;
  const srcW = source.width;
  const srcH = source.height;
  // Source column/row -> destination bucket is monotonic, so each destination
  // column/row owns one contiguous source range [start, end). Uint32, not
  // Uint16: an index passes 65,535 for a very wide result.
  const xStart = new Uint32Array(dstW + 1);
  const yStart = new Uint32Array(dstH + 1);
  bucketStarts(srcW, dstW, xStart);
  bucketStarts(srcH, dstH, yStart);
  // Float64, not Uint32: a colour sum grows by up to 255 x 255 per sample and wraps a 32-bit
  // accumulator after 66,052 samples, which one output pixel of a steep reduction exceeds.
  // One destination row of accumulators stays cache resident.
  const accR = new Float64Array(dstW);
  const accG = new Float64Array(dstW);
  const accB = new Float64Array(dstW);
  const accA = new Float64Array(dstW);
  const srcData = source.data;
  const out = new Uint8Array(dstW * dstH * 4);
  for (let dy = 0; dy < dstH; dy += 1) {
    accR.fill(0);
    accG.fill(0);
    accB.fill(0);
    accA.fill(0);
    const y0 = yStart[dy]!;
    const y1 = yStart[dy + 1]!;
    for (let sy = y0; sy < y1; sy += 1) {
      const rowOffset = sy * srcW * 4;
      for (let dx = 0; dx < dstW; dx += 1) {
        let r = accR[dx]!;
        let g = accG[dx]!;
        let b = accB[dx]!;
        let al = accA[dx]!;
        const x1 = xStart[dx + 1]!;
        let o = rowOffset + xStart[dx]! * 4;
        for (let sx = xStart[dx]!; sx < x1; sx += 1) {
          const a = srcData[o + 3]!;
          if (a > 0) {
            r += srcData[o]! * a;
            g += srcData[o + 1]! * a;
            b += srcData[o + 2]! * a;
            al += a;
          }
          o += 4;
        }
        accR[dx] = r;
        accG[dx] = g;
        accB[dx] = b;
        accA[dx] = al;
      }
    }
    const rows = y1 - y0;
    for (let dx = 0; dx < dstW; dx += 1) {
      const totalA = accA[dx]!;
      const samples = rows * (xStart[dx + 1]! - xStart[dx]!);
      if (totalA === 0 || samples === 0) continue;
      const outOffset = (dy * dstW + dx) * 4;
      out[outOffset] = Math.round(accR[dx]! / totalA);
      out[outOffset + 1] = Math.round(accG[dx]! / totalA);
      out[outOffset + 2] = Math.round(accB[dx]! / totalA);
      out[outOffset + 3] = Math.round(totalA / samples);
    }
  }
  return { width: dstW, height: dstH, data: out };
}

/** starts[d] = first source index whose bucket is d (bucket = min(dst-1, floor(s*dst/src))); starts[dst] = src. */
function bucketStarts(srcLen: number, dstLen: number, starts: Uint32Array): void {
  let next = 0;
  for (let s = 0; s < srcLen; s += 1) {
    const d = Math.min(dstLen - 1, Math.floor((s * dstLen) / srcLen));
    while (next <= d) {
      starts[next] = s;
      next += 1;
    }
  }
  while (next <= dstLen) {
    starts[next] = srcLen;
    next += 1;
  }
}
