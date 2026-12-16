import { describe, expect, it } from 'vitest';
import type { PixelBuffer } from '@/lib/export/encode';
import { downsamplePixelBuffer, fittedDimensionsForEdge } from '@/lib/image/downsamplePixelBuffer';
import { downsamplePixelBuffer as reExported } from '@/lib/library/projectDocuments';

describe('downsamplePixelBuffer leaf', () => {
  it('is the same function projectDocuments re-exports', () => {
    expect(reExported).toBe(downsamplePixelBuffer);
  });
  it('averages alpha-weighted and never upscales', () => {
    const data = new Uint8Array([255, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const out = downsamplePixelBuffer({ width: 4, height: 1, data }, 2);
    expect(out.width).toBe(2);
    expect(Array.from(out.data.slice(0, 4))).toEqual([255, 0, 0, 128]);
    const same = downsamplePixelBuffer({ width: 4, height: 1, data }, 100);
    expect(same.data).toEqual(data);
    expect(same.data).not.toBe(data);
  });
  it('keeps colour when one output pixel averages more than 66,052 opaque samples', () => {
    // 255 x 255 per sample overflows a 32-bit sum after 66,052 samples.
    const width = 70_000;
    const data = new Uint8Array(width * 4).fill(255);
    const out = downsamplePixelBuffer({ width, height: 1, data }, 1);
    expect(Array.from(out.data)).toEqual([255, 255, 255, 255]);
  });
  it('keeps the right-hand columns of a result wider than 65,536 pixels', () => {
    const width = 70_000;
    const data = new Uint8Array(width * 4).fill(255);
    const out = downsamplePixelBuffer({ width, height: 1, data }, 66_000);
    expect(out.width).toBe(66_000);
    expect(Array.from(out.data.subarray((out.width - 1) * 4))).toEqual([255, 255, 255, 255]);
    expect(out.data.every(value => value === 255)).toBe(true);
  });
});

/** The previous scatter-accumulate implementation, kept as the parity reference. */
function referenceDownsample(source: PixelBuffer, maxEdge: number): PixelBuffer {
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

describe('downsamplePixelBuffer bucketed accumulation parity', () => {
  function raster(width: number, height: number, seed: number): PixelBuffer {
    const data = new Uint8Array(width * height * 4);
    let state = seed;
    for (let i = 0; i < data.length; i += 4) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      data[i] = state & 255;
      data[i + 1] = (state >>> 8) & 255;
      data[i + 2] = (state >>> 16) & 255;
      const mode = (state >>> 24) & 7;
      data[i + 3] = mode === 0 ? 0 : mode === 1 ? 255 : (state >>> 5) & 255;
    }
    return { width, height, data };
  }
  const cases: Array<[number, number, number]> = [
    [37, 23, 10],
    [101, 7, 13],
    [7, 101, 13],
    [640, 480, 100],
    [999, 1001, 333],
    [3, 5, 2],
    [1000, 1, 7],
    [2, 2, 1],
  ];
  for (const [w, h, edge] of cases) {
    it(`matches the scatter reference at ${w}x${h} -> ${edge}`, () => {
      const src = raster(w, h, w * 31 + h);
      const a = downsamplePixelBuffer(src, edge);
      const b = referenceDownsample(src, edge);
      expect(a.width).toBe(b.width);
      expect(a.height).toBe(b.height);
      expect(Buffer.from(a.data).equals(Buffer.from(b.data))).toBe(true);
    });
  }
  it('matches on fully transparent input', () => {
    const src = { width: 9, height: 9, data: new Uint8Array(9 * 9 * 4) };
    expect(Array.from(downsamplePixelBuffer(src, 4).data)).toEqual(Array.from(referenceDownsample(src, 4).data));
  });
});
