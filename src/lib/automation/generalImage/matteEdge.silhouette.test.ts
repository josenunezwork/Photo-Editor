import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Raster, Rgb } from './layerProgramTypes';
import { refineSilhouette } from './matteEdge';

const FG: Rgb = [40, 70, 130];
const BG: Rgb = [245, 240, 235];

function scene(size: number) {
  const data = new Uint8Array(size * size * 4);
  const alpha = new Uint8Array(size * size);
  let seed = 12345;
  const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const c = size / 2, radius = size * 0.35;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    const cover = Math.max(0, Math.min(1, radius - Math.hypot(x - c, y - c) + 0.5));
    const shifted = Math.max(0, Math.min(1, radius - Math.hypot(x - c - 1, y - c) + 0.5));
    alpha[i] = Math.round(255 * (1 - cover) * 0 + 255 * (1 - shifted));
    const px = [0, 1, 2].map(k => {
      const v = encodeLinear(cover * SRGB8_TO_LINEAR[FG[k]!]! + (1 - cover) * SRGB8_TO_LINEAR[BG[k]!]!);
      return Math.max(0, Math.min(255, v + Math.round((rand() - 0.5) * 6)));
    });
    data.set([...px, 255], i * 4);
  }
  return { data, alpha };
}

function hash(...arrays: ArrayLike<number>[]): string {
  let h = 2166136261;
  for (const a of arrays) for (let i = 0; i < a.length; i++) h = Math.imul(h ^ (a[i]! & 0xffff), 16777619) >>> 0;
  return h.toString(16);
}

function run(backdrop: Rgb | null, withProtection: boolean) {
  const size = 96;
  const { data, alpha } = scene(size);
  const source: Raster = { width: size, height: size, data };
  const roi = { x: 0, y: 0, width: size, height: size };
  const destination: Raster = { width: size, height: size, data: new Uint8Array(data.length) };
  for (let i = 0; i < size * size; i++) {
    const p = i * 4, a = alpha[i]!;
    destination.data.set(backdrop ? [...BG, 255] : [data[p]!, data[p + 1]!, data[p + 2]!, 255 - a], p);
  }
  const protection = withProtection ? Uint8Array.from({ length: size * size }, (_, i) => i % size < 8 ? 255 : 0) : (undefined as never);
  const coverage = refineSilhouette(source, roi, alpha, destination, backdrop, 1, protection)!;
  return { destination, coverage, size };
}

describe('refineSilhouette parity', () => {
  it('matches the frozen reference output with a backdrop', () => {
    const r = run(BG, false);
    expect(hash(r.destination.data, r.coverage)).toBe('eb71a6fa');
  });
  it('matches the frozen reference output without a backdrop', () => {
    const r = run(null, false);
    expect(hash(r.destination.data, r.coverage)).toBe('6c1f7ec');
  });
  it('still copies protected pixels and writes only contour pixels', () => {
    const r = run(BG, true);
    expect(hash(r.destination.data, r.coverage)).toBe('3ebb5f96');
    const touched = r.coverage.reduce((n, v) => n + (v & 256 ? 1 : 0), 0);
    expect(touched).toBeGreaterThan(0);
    expect(touched).toBeLessThan(r.size * r.size * 0.2);
  });
});
