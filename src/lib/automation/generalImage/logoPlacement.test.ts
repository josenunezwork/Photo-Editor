import { describe, expect, it } from 'vitest';
import { applyHomography, homographyFromUnitSquare, invertHomography, type QuadCorners } from '@/lib/homography';
import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { RgbaImage } from '@/lib/marketplace/types';
import { brandMarkAnchorBox, brandMarkInkCorners, brandMarkStampLayer, paintBrandMark, prepareBrandMark,
  replaceDetectedBrandMark, type DetectedBrandMark } from './logoPlacement';

function flat(width: number, height: number, rgba: readonly number[]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { width, height, data };
}

function bounds(corners: QuadCorners) {
  const xs = corners.map(point => point.x), ys = corners.map(point => point.y);
  const x = Math.floor(Math.min(...xs)), y = Math.floor(Math.min(...ys));
  return { x, y, width: Math.ceil(Math.max(...xs)) - x, height: Math.ceil(Math.max(...ys)) - y };
}

const corners: QuadCorners = [{ x: 25, y: 16 }, { x: 71, y: 37 }, { x: 61, y: 53 }, { x: 17, y: 36 }];
const placement = { kind: 'surface-quad', corners } as const;
const inverse = invertHomography(homographyFromUnitSquare(corners)!)!;
const inside = (x: number, y: number) => {
  const uv = applyHomography(inverse, { x: x + 0.5, y: y + 0.5 })!;
  return uv.x >= -1e-9 && uv.x <= 1 + 1e-9 && uv.y >= -1e-9 && uv.y <= 1 + 1e-9;
};

describe('brand mark placement', () => {
  it.each([[1200, 1600], [1600, 1600], [2400, 1600]])('measures width and both margins on the short edge (%i × %i)', (width, height) => {
    const rect = brandMarkAnchorBox({ width, height }, { width: 30, height: 12 }, {
      kind: 'canvas-anchor', corner: 'bottom-right', size: 0.2, insetX: 0.04, insetY: 0.03,
    })!;
    const edge = Math.min(width, height);
    expect(rect.width / edge).toBe(0.2);
    expect((width - rect.x - rect.width) / edge).toBe(0.04);
    expect((height - rect.y - rect.height) / edge).toBe(0.03);
  });

  it('maps all four measured corners and writes zero pixels outside their projection or in protected content', () => {
    const asset = flat(12, 5, [255, 0, 0, 255]);
    const source = flat(100, 70, [248, 248, 248, 255]);
    const allowed = new Uint8Array(source.width * source.height).fill(255);
    const protectedPixel = 36 * source.width + 42;
    allowed[protectedPixel] = 0;
    source.data.set([255, 0, 0, 185], protectedPixel * 4);
    const out = paintBrandMark(source, asset, placement, { allowed })!;
    const forward = homographyFromUnitSquare(corners)!;
    const units = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    for (const [index, corner] of corners.entries()) {
      const p = applyHomography(forward, units[index]!)!;
      expect(Math.hypot(corner.x - p.x, corner.y - p.y)).toBeLessThan(0.5);
    }
    let written = 0;
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const i = y * source.width + x;
      if (i !== protectedPixel && inside(x, y)) { written++; continue; }
      expect(out.data.subarray(i * 4, i * 4 + 4)).toEqual(source.data.subarray(i * 4, i * 4 + 4));
    }
    expect(written).toBeGreaterThan(800);
    expect(out.data[(38 * source.width + 50) * 4 + 1]).toBe(0);
  });

  it('estimates a planted perspective footprint from raster ink with at most two pixels of corner error', () => {
    const box = bounds(corners);
    const ink = Uint8Array.from({ length: box.width * box.height }, (_, i) =>
      inside(box.x + i % box.width, box.y + Math.floor(i / box.width)) ? 255 : 0);
    const detected = brandMarkInkCorners(box, ink)!;
    expect(Math.max(...detected.map((p, i) => Math.hypot(p.x - corners[i]!.x, p.y - corners[i]!.y)))).toBeLessThan(2);
  });

  it.each([1, 2.15])('replays the measured ink and quad with zero collateral writes at scale %s', scale => {
    const box = bounds(corners);
    const ink = Uint8Array.from({ length: box.width * box.height }, (_, i) =>
      inside(box.x + i % box.width, box.y + Math.floor(i / box.width)) ? 255 : 0);
    const grid = { width: 100, height: 70 };
    const detected: DetectedBrandMark = { grid, box, ink, corners };
    const source = flat(Math.round(grid.width * scale), Math.round(grid.height * scale), [247, 247, 247, 255]);
    const sx = source.width / grid.width, sy = source.height / grid.height;
    const allowed = new Uint8Array(source.width * source.height).fill(255);
    let footprint = 0;
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const gx = Math.floor((x + 0.5) / sx) - box.x, gy = Math.floor((y + 0.5) / sy) - box.y;
      if (gx < 0 || gy < 0 || gx >= box.width || gy >= box.height || !ink[gy * box.width + gx]) continue;
      source.data.set([35, 50, 98, 255], (y * source.width + x) * 4);
      footprint++;
    }
    const adversarial = Math.floor((box.y + box.height + 1) * sy) * source.width + Math.floor(box.x * sx);
    source.data.set([35, 50, 98, 137], adversarial * 4);
    allowed[adversarial] = 0;
    const result = replaceDetectedBrandMark(source, flat(16, 8, [190, 20, 10, 255]), detected, allowed)!;
    let changed = 0;
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const i = y * source.width + x, p = i * 4;
      const gx = Math.floor((x + 0.5) / sx) - box.x, gy = Math.floor((y + 0.5) / sy) - box.y;
      const old = gx >= 0 && gy >= 0 && gx < box.width && gy < box.height && ink[gy * box.width + gx];
      const uv = applyHomography(inverse, { x: (x + 0.5) / sx, y: (y + 0.5) / sy });
      const projected = uv && uv.x >= 0 && uv.x <= 1 && uv.y >= 0 && uv.y <= 1;
      if (!allowed[i] || (!old && !projected)) expect(result.data.subarray(p, p + 4)).toEqual(source.data.subarray(p, p + 4));
      else if (source.data[p] !== result.data[p]) changed++;
      if (result.data[p + 3] !== source.data[p + 3]) throw new Error('Alpha changed.');
    }
    expect(changed).toBeGreaterThan(0.9 * footprint);
  });

  it('keys a solid matte in linear light while refusing a mixed border', () => {
    const opaque = flat(20, 10, [255, 255, 255, 255]);
    for (let y = 2; y < 8; y++) for (let x = 5; x < 15; x++) {
      opaque.data.set(x === 5 ? [188, 188, 188, 255] : [0, 0, 0, 255], (y * 20 + x) * 4);
    }
    const keyed = prepareBrandMark(opaque)!;
    expect(keyed).toMatchObject({ width: 10, height: 6 });
    expect(keyed.data.slice(0, 3)).toEqual(Uint8Array.of(0, 0, 0));
    expect(keyed.data[3]).toBeGreaterThanOrEqual(126);
    expect(keyed.data[3]).toBeLessThanOrEqual(128);
    for (let x = 0; x < 20; x++) opaque.data.set([x * 11, (20 - x) * 9, 70, 255], x * 4);
    expect(prepareBrandMark(opaque)).toBeNull();
  });

  it('adapts dark monochrome stamps on dark surfaces independently of print matching', () => {
    const asset = flat(4, 4, [20, 20, 20, 255]);
    const layer = brandMarkStampLayer(asset, { width: 13, height: 13 }, [19, 19, 19]);
    const contrast = (SRGB8_TO_LINEAR[layer.data[0]!]! + 0.05) / (SRGB8_TO_LINEAR[19]! + 0.05);
    expect(contrast).toBeGreaterThan(3);
    expect(brandMarkStampLayer(asset, asset, [245, 245, 245]).data).toEqual(asset.data);
  });

  it('adapts a light print to warm local illumination, shadows, and grain', () => {
    const asset = flat(12, 5, [228, 228, 228, 255]);
    const source = flat(100, 70, [104, 81, 62, 255]);
    for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
      const p = (y * source.width + x) * 4;
      const tweak = Math.round((x - 50) * 0.8) + (y % 2 ? 3 : -3);
      for (let c = 0; c < 3; c++) source.data[p + c] = source.data[p + c]! + tweak;
    }
    const printed = paintBrandMark(source, asset, placement, { finish: 'printed' })!;
    const plain = paintBrandMark(source, asset, placement)!;
    const p = (30 * source.width + 35) * 4, q = (42 * source.width + 62) * 4;
    expect(plain.data[p]).toBe(plain.data[q]);
    expect(printed.data[p]).toBeLessThan(printed.data[q]!);
    expect(printed.data[p]).toBeGreaterThan(printed.data[p + 2]!);
    expect(printed.data[p + 2]).not.toBe(printed.data[p + source.width * 4 + 2]);
  });
});
