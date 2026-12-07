import type { PixelBuffer } from '@/lib/export/encode';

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
  const dstCount = dstW * dstH;
  // Float64, not Uint32: a colour sum grows by up to 255 x 255 per sample and wraps a 32-bit
  // accumulator after 66,052 samples, which one output pixel of a steep reduction exceeds.
  const accR = new Float64Array(dstCount);
  const accG = new Float64Array(dstCount);
  const accB = new Float64Array(dstCount);
  const accA = new Float64Array(dstCount);
  const accSamples = new Uint32Array(dstCount);
  // Uint32, not Uint16: a destination column index passes 65,535 for a very wide result.
  const xMap = new Uint32Array(source.width);
  for (let sx = 0; sx < source.width; sx += 1) {
    xMap[sx] = Math.min(dstW - 1, Math.floor((sx * dstW) / source.width));
  }
  const srcData = source.data;
  for (let sy = 0; sy < source.height; sy += 1) {
    const dyOffset = Math.min(dstH - 1, Math.floor((sy * dstH) / source.height)) * dstW;
    let srcOffset = sy * source.width * 4;
    for (let sx = 0; sx < source.width; sx += 1) {
      const dstIdx = dyOffset + xMap[sx]!;
      const a = srcData[srcOffset + 3]!;
      if (a > 0) {
        accR[dstIdx] = accR[dstIdx]! + srcData[srcOffset]! * a;
        accG[dstIdx] = accG[dstIdx]! + srcData[srcOffset + 1]! * a;
        accB[dstIdx] = accB[dstIdx]! + srcData[srcOffset + 2]! * a;
        accA[dstIdx] = accA[dstIdx]! + a;
      }
      accSamples[dstIdx] = accSamples[dstIdx]! + 1;
      srcOffset += 4;
    }
  }
  const out = new Uint8Array(dstCount * 4);
  for (let index = 0; index < dstCount; index += 1) {
    const totalA = accA[index]!;
    const samples = accSamples[index]!;
    if (totalA === 0 || samples === 0) continue;
    const outOffset = index * 4;
    out[outOffset] = Math.round(accR[index]! / totalA);
    out[outOffset + 1] = Math.round(accG[index]! / totalA);
    out[outOffset + 2] = Math.round(accB[index]! / totalA);
    out[outOffset + 3] = Math.round(totalA / samples);
  }
  return { width: dstW, height: dstH, data: out };
}
