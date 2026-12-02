import { describe, expect, it } from 'vitest';
import type { Raster } from './layerProgramTypes';
import { computePhotoPhysicsProfile, memoizedPhotoPhysicsProfile, photoGradientTolerance } from './photoPhysicsProfile';

function sampledRaster(
  width: number, height: number, pixel: (x: number, y: number) => readonly [number, number, number],
): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x, y);
      const offset = (y * width + x) * 4;
      data[offset] = Math.round(r);
      data[offset + 1] = Math.round(g);
      data[offset + 2] = Math.round(b);
      data[offset + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('computePhotoPhysicsProfile', () => {
  it('shares the measured profile only across uses of the same raster', () => {
    const raster = { width: 12, height: 12, data: new Uint8Array(12 * 12 * 4).fill(255) };
    const profile = memoizedPhotoPhysicsProfile(raster);
    expect(profile).toEqual(computePhotoPhysicsProfile(raster));
    expect(memoizedPhotoPhysicsProfile(raster)).toBe(profile);
    expect(memoizedPhotoPhysicsProfile({ ...raster, data: raster.data.slice() })).not.toBe(profile);
  });

  it('separates flat-patch noise from texture and leaves uniform or transparent inputs unclassified', () => {
    const image = sampledRaster(311, 293, () => [152, 152, 152]);
    expect(computePhotoPhysicsProfile(image)).toEqual({
      sigmaFlat: 0, jpegBlockPhase: { x: null, y: null }, chromaEdgeWidth: { cr: null, cb: null }, sceneLightVector: null,
    });
    const noisy = sampledRaster(311, 293, (x, y) => {
      const bits = Math.imul(x + 987, 2654435761) ^ Math.imul(y + 53, 1597334677);
      const noise = (Math.imul(bits ^ (bits >>> 16), 2246822519) >>> 29) - 4;
      const value = 152 + noise + (x < 220 ? 32 * Math.sin(x * 1.2) : 0);
      return [value, value, value];
    });
    const { sigmaFlat } = computePhotoPhysicsProfile(noisy);
    expect(sigmaFlat).toBeGreaterThan(1.5);
    expect(sigmaFlat).toBeLessThan(3);
    expect(photoGradientTolerance(sigmaFlat!, 10) - photoGradientTolerance(sigmaFlat!, 0)).toBeCloseTo(3.5);
    expect(computePhotoPhysicsProfile({ ...image, data: new Uint8Array(image.data.length) }).sigmaFlat).toBeNull();
  });

  it('recovers both block phases after a native-grid crop', () => {
    const image = sampledRaster(311, 293, (x, y) => {
      const bx = (x + 5) >> 3;
      const by = (y + 3) >> 3;
      const level = 152 + (Math.imul(bx + 113, 2654435761) ^ Math.imul(by + 12, 1597334677) & 0xffffffff) % 16;
      return [level, level, level];
    });
    expect(computePhotoPhysicsProfile(image).jpegBlockPhase).toEqual({ x: 3, y: 5 });
  });

  it('measures broad Cb and Cr transitions paired with sharp luma, and declines sharp chroma', () => {
    const edgeRaster = (blur: boolean) => sampledRaster(312, 293, (x) => {
      const position = x % 26 - 13;
      const luma = position >= 0 ? 145 : 100;
      const progress = blur ? Math.min(1, Math.max(0, (position + 3) / 5)) : Number(position >= 0);
      const r = luma + 55 * progress;
      const b = luma - 45 * progress;
      return [r, (luma - 0.2126 * r - 0.0722 * b) / 0.7152, b];
    });
    const { cr, cb } = computePhotoPhysicsProfile(edgeRaster(true)).chromaEdgeWidth;
    expect(cr).toBeCloseTo(4, 0);
    expect(cb).toBeCloseTo(4, 0);
    expect(computePhotoPhysicsProfile(edgeRaster(false)).chromaEdgeWidth).toEqual({ cr: null, cb: null });
  });

  it('fits the image-plane light gradient in linear light', () => {
    const image = sampledRaster(311, 293, (x, y) => {
      const linear = 0.2 + 0.5 * x / 311 - 0.1 * y / 293;
      const encoded = 255 * (1.055 * linear ** (1 / 2.4) - 0.055);
      return [encoded, encoded, encoded];
    });
    const light = computePhotoPhysicsProfile(image).sceneLightVector;
    expect(light?.x).toBeCloseTo(0.5, 2);
    expect(light?.y).toBeCloseTo(-0.1, 2);
  });

  it('profiles 4000 × 4000 without scanning the entire raster', () => {
    const image = sampledRaster(4000, 4000, (x, y) => {
      const value = 80 + ((x + y) & 63);
      return [value, value + (x & 7), value];
    });
    computePhotoPhysicsProfile(image);
    const timings = Array.from({ length: 30 }, () => {
      const start = performance.now();
      computePhotoPhysicsProfile(image);
      return performance.now() - start;
    }).sort((a, b) => a - b);
    console.info(`4000×4000 profile: median=${timings[15]!.toFixed(3)} ms p95=${timings[28]!.toFixed(3)} ms (30 warmed runs)`);
    expect(timings[15]).toBeLessThanOrEqual(10);
  });
});
