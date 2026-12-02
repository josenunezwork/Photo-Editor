import { describe, expect, it } from 'vitest';
import { resampleRetainedMask } from './nativeMaskReplay';
import { applyNativeRetainedAdjustment, nativeRetainedAdjustmentMask } from './operationPlanRunner';

const maskSize = { width: 1024, height: 768 };
const adjustment = { id: 'lift', name: 'Lift', node: { type: 'exposure', params: { exposure: 1 } }, maskSize } as const;

describe('retained adjustment mask projection', () => {
  it('corrects spill and a missed rim at a slanted edge on a 12 MP shadow gradient', () => {
    const width = 4000, height = 3000;
    const data = new Uint8Array(width * height * 4);
    const left = (y: number) => 1250 + y / 3;
    const right = (y: number) => left(y) + 600;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const value = (x + 0.5 >= left(y + 0.5) && x + 0.5 < right(y + 0.5) ? 46 : 108) + (y >> 7);
        const p = (y * width + x) * 4;
        data[p] = data[p + 1] = data[p + 2] = value;
        data[p + 3] = 255;
      }
    }
    const mask = new Uint8Array(maskSize.width * maskSize.height);
    const scale = width / maskSize.width;
    for (let y = 0; y < maskSize.height; y++) {
      const nativeY = (y + 0.5) * scale;
      const start = Math.ceil((left(nativeY) - 2) / scale - 0.5);
      const end = Math.ceil((right(nativeY) - 1) / scale - 0.5);
      mask.fill(255, y * maskSize.width + start, y * maskSize.width + end);
    }

    const source = { width, height, data };
    const step = { ...adjustment, mask };
    const beforeProjection = performance.now();
    const oldMask = resampleRetainedMask(mask, maskSize.width, maskSize.height, width, height, 'inward-bilinear');
    const beforeSnap = performance.now();
    const native = nativeRetainedAdjustmentMask(step, source);
    const afterSnap = performance.now();
    const before = applyNativeRetainedAdjustment(source, step, oldMask).data;
    const after = applyNativeRetainedAdjustment(source, step, native).data;
    let oldSpill = 0, newSpill = 0, maxRim = 0, outgrowth = 0, untouchedInterior = 0;
    for (let y = 0; y < height; y++) {
      const edge = left(y + 0.5);
      for (let x = Math.floor(edge) - 6; x + 0.5 <= edge - 3; x++) {
        const p = (y * width + x) * 4;
        oldSpill += Number(before[p]! - data[p]! > 8);
        newSpill += Number(after[p]! - data[p]! > 8);
      }
      const end = Math.ceil(right(y + 0.5) - 0.5);
      let rim = 0;
      while (rim < 6 && native[y * width + end - 1 - rim]! < 128) rim++;
      maxRim = Math.max(maxRim, rim);
      for (let x = end - 6; x < end + 6; x++) {
        const i = y * width + x;
        if (!oldMask[i] && native[i]) outgrowth++;
      }
      untouchedInterior += Number(native[y * width + end - 20] === 255);
    }
    console.info(`nativeRetainedAdjustmentMask reached=1 oldSpill=${oldSpill} newSpill=${newSpill} rim=${maxRim} growth=${outgrowth} legacyMs=${(beforeSnap - beforeProjection).toFixed(1)} guidedMs=${(afterSnap - beforeSnap).toFixed(1)}`);
    expect(oldSpill).toBeGreaterThan(0);
    expect(newSpill).toBe(0);
    expect(maxRim).toBeLessThanOrEqual(1);
    expect(outgrowth).toBeGreaterThan(0);
    expect(untouchedInterior).toBe(height);
  });

  it.each([[10, true], [12, true], [15, false]] as const)('keeps the inward projection at width %i with edge=%s', (width, edge) => {
    const maskSize = { width: 10, height: 10 };
    const mask = Uint8Array.from({ length: 100 }, (_, i) => i % 10 < 4 ? 255 : i % 10 === 4 ? 80 : 0);
    const data = new Uint8Array(width * width * 4).fill(255);
    if (edge) {
      for (let i = 0; i < width * width; i++) {
        if (i % width < width / 2) data.fill(50, i * 4, i * 4 + 3);
      }
    }
    const source = { width, height: width, data };
    const before = resampleRetainedMask(mask, 10, 10, width, width, 'inward-bilinear');
    expect(nativeRetainedAdjustmentMask({ ...adjustment, maskSize, mask }, source)).toEqual(before);
  });
});
