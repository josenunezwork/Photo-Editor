import { describe, expect, it } from 'vitest';
import { edgeDistance, edgeDistancePasses, measureSceneCompressionArtefacts, type Planes } from './compressionRepair';
import type { Raster } from './layerProgramTypes';

// The relaxation version this replaced (cap full-frame sweeps), kept verbatim as the oracle.
function oracleEdgeDistance(planes: Planes, plane: Float32Array, threshold: number, cap: number): Uint8Array {
  const { width, height, opaque } = planes;
  const n = width * height;
  const dist = new Uint8Array(n).fill(cap + 1);
  for (let yy = 0; yy < height; yy += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = yy * width + x;
      if (!opaque[i]) continue;
      const v = plane[i]!;
      const step = Math.max(
        x > 0 && opaque[i - 1] ? Math.abs(v - plane[i - 1]!) : 0,
        x + 1 < width && opaque[i + 1] ? Math.abs(plane[i + 1]! - v) : 0,
        yy > 0 && opaque[i - width] ? Math.abs(v - plane[i - width]!) : 0,
        yy + 1 < height && opaque[i + width] ? Math.abs(plane[i + width]! - v) : 0,
      );
      if (step >= threshold) dist[i] = 0;
    }
  }
  for (let d = 1; d <= cap; d += 1) {
    for (let yy = 0; yy < height; yy += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = yy * width + x;
        if (dist[i]! <= d) continue;
        if ((x > 0 && dist[i - 1] === d - 1) || (x + 1 < width && dist[i + 1] === d - 1)
          || (yy > 0 && dist[i - width] === d - 1) || (yy + 1 < height && dist[i + width] === d - 1)
          || (x > 0 && yy > 0 && dist[i - width - 1] === d - 1) || (x + 1 < width && yy > 0 && dist[i - width + 1] === d - 1)
          || (x > 0 && yy + 1 < height && dist[i + width - 1] === d - 1)
          || (x + 1 < width && yy + 1 < height && dist[i + width + 1] === d - 1)) dist[i] = d;
      }
    }
  }
  return dist;
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

function planesOf(width: number, height: number, value: (x: number, y: number) => number, opaque: (x: number, y: number) => boolean): Planes {
  const n = width * height;
  const y = new Float32Array(n), o = new Uint8Array(n);
  for (let yy = 0; yy < height; yy += 1) for (let x = 0; x < width; x += 1) {
    y[yy * width + x] = value(x, yy);
    o[yy * width + x] = opaque(x, yy) ? 1 : 0;
  }
  return { width, height, y, cb: new Float32Array(n), cr: new Float32Array(n), opaque: o };
}

const all = () => true;
const CAPS = [0, 1, 3, 6];
const THRESHOLDS = [24, 32];

const cases: Array<[string, Planes]> = (() => {
  const r = rng(7);
  const noise = Array.from({ length: 61 * 47 }, () => r() * 255);
  const sparse = Array.from({ length: 53 * 41 }, () => (r() < 0.003 ? 200 : 40));
  const mask = Array.from({ length: 53 * 41 }, () => r() < 0.6);
  return [
    ['random noise', planesOf(61, 47, (x, y) => noise[y * 61 + x]!, all)],
    ['sparse seeds', planesOf(53, 41, (x, y) => sparse[y * 53 + x]!, all)],
    ['single seed', planesOf(37, 29, (x, y) => (x === 18 && y === 11 ? 255 : 0), all)],
    ['single seed in a corner', planesOf(23, 19, (x, y) => (x === 0 && y === 0 ? 255 : 0), all)],
    ['seeds at every border', planesOf(31, 27, (x, y) => (x === 0 || y === 0 || x === 30 || y === 26 ? 200 : 10), all)],
    ['no seeds at all', planesOf(17, 13, () => 90, all)],
    ['opaque mask with holes and islands', planesOf(64, 48, (x, y) => ((x >> 3) + (y >> 3)) % 2 ? 220 : 20,
      (x, y) => !((x - 20) ** 2 + (y - 20) ** 2 < 64) && !(x > 40 && x < 56 && y > 8 && y < 40 && !(x > 45 && x < 50 && y > 20 && y < 26)))],
    ['random opaque mask over noise', planesOf(53, 41, (x, y) => noise[(y * 53 + x) % noise.length]!, (x, y) => mask[y * 53 + x]!)],
    ['all transparent', planesOf(29, 23, (x, y) => noise[y * 29 + x]!, () => false)],
    ['1 x N', planesOf(1, 97, (_x, y) => (y % 23 === 5 ? 255 : 0), all)],
    ['N x 1', planesOf(97, 1, x => (x % 19 === 3 ? 255 : 0), all)],
    ['1 x 1', planesOf(1, 1, () => 0, all)],
  ];
})();

describe('edgeDistance: two raster passes equal the capped relaxation byte for byte', () => {
  for (const [name, planes] of cases) {
    it(name, () => {
      for (const cap of CAPS) for (const threshold of THRESHOLDS) {
        const before = edgeDistancePasses.count;
        const got = edgeDistance(planes, planes.y, threshold, cap);
        expect(edgeDistancePasses.count - before).toBe(2);
        expect(Array.from(got)).toEqual(Array.from(oracleEdgeDistance(planes, planes.y, threshold, cap)));
      }
    });
  }

  it('reaches the two-pass transform from measureSceneCompressionArtefacts (two calls, two passes each)', async () => {
    const width = 96, height = 80;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      const v = ((i % width) >> 4) % 2 ? 200 : 40;
      data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
    }
    const image: Raster = { width, height, data };
    const before = edgeDistancePasses.count;
    await measureSceneCompressionArtefacts(image, { width, height }, undefined, new AbortController().signal);
    expect(edgeDistancePasses.count - before).toBe(4);
  });
});
