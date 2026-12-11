import { describe, expect, it } from 'vitest';
import { dilateSquare, generalImageSubjectRim, rankCropsWithOptions, subjectRimStats } from './criticCoverageKernel';
import type { Raster } from './layerProgramTypes';

// Synthetic pixels only. The null-subject rim (a whole-frame Sobel pass plus a histogram) is memoised per source
// buffer; every rim must stay byte-equal to the pre-memo implementation, copied here verbatim as the oracle.

const RIM_HALF_BAND = 12, EDGE_DECILE = 0.9;
function oracleSubjectRim(source: Uint8Array, width: number, height: number, subject: Uint8Array | null): Uint8Array {
  const N = width * height;
  if (subject) {
    const inside = new Uint8Array(N), outside = new Uint8Array(N);
    let any = false;
    for (let i = 0; i < N; i++) { if (subject[i]) { inside[i] = 1; any = true; } else outside[i] = 1; }
    if (any) {
      const grown = dilateSquare(inside, width, height, RIM_HALF_BAND), shrunkOutside = dilateSquare(outside, width, height, RIM_HALF_BAND), rim = new Uint8Array(N);
      for (let i = 0; i < N; i++) rim[i] = grown[i]! && shrunkOutside[i]! ? 1 : 0;
      return rim;
    }
  }
  const lum = new Float32Array(N), magnitude = new Float32Array(N);
  for (let i = 0; i < N; i++) lum[i] = 0.299 * source[i * 4]! + 0.587 * source[i * 4 + 1]! + 0.114 * source[i * 4 + 2]!;
  const histogram = new Uint32Array(1024); let samples = 0;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    const gx = lum[i - width + 1]! + 2 * lum[i + 1]! + lum[i + width + 1]! - lum[i - width - 1]! - 2 * lum[i - 1]! - lum[i + width - 1]!;
    const gy = lum[i + width - 1]! + 2 * lum[i + width]! + lum[i + width + 1]! - lum[i - width - 1]! - 2 * lum[i - width]! - lum[i - width + 1]!;
    const m = Math.hypot(gx, gy); magnitude[i] = m; histogram[Math.min(1023, Math.floor(m))]++; samples++;
  }
  const rim = new Uint8Array(N);
  if (!samples) return rim;
  let threshold = 0;
  for (let seen = 0; threshold < 1024; threshold++) { seen += histogram[threshold]!; if (seen >= EDGE_DECILE * samples) break; }
  for (let i = 0; i < N; i++) if (magnitude[i]! > Math.max(threshold, 0)) rim[i] = 1;
  return rim;
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
function image(width: number, height: number, paint: (x: number, y: number, next: () => number) => [number, number, number, number]): Uint8Array {
  const next = rng(width * 131 + height), data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y, next), (y * width + x) * 4);
  return data;
}
const scenes: Record<string, { width: number; height: number; data: Uint8Array }> = {
  flat: { width: 40, height: 30, data: image(40, 30, () => [128, 128, 128, 255]) },
  hardEdges: { width: 64, height: 48, data: image(64, 48, (x, y) => (x > 20 && x < 44 && y > 10 && y < 36 ? [250, 10, 10, 255] : [5, 5, 240, 255])) },
  noise: { width: 57, height: 33, data: image(57, 33, (_x, _y, next) => [Math.floor(next() * 256), Math.floor(next() * 256), Math.floor(next() * 256), 255]) },
  transparent: { width: 50, height: 50, data: image(50, 50, (x, y, next) => [x * 5 % 256, y * 3 % 256, Math.floor(next() * 256), 0]) },
  oneByN: { width: 1, height: 37, data: image(1, 37, (_x, y) => [y * 7, y * 7, y * 7, 255]) },
  nByOne: { width: 41, height: 1, data: image(41, 1, x => [x * 6, 0, 0, 255]) },
  threeByThree: { width: 3, height: 3, data: image(3, 3, (x, y) => [x * 100, y * 100, 50, 255]) },
};

describe('generalImageSubjectRim memo', () => {
  it('stays byte-equal to the pre-memo rim on every synthetic scene, null subject and subject matte, first and repeat call', () => {
    for (const [name, scene] of Object.entries(scenes)) {
      const { width, height, data } = scene;
      const matte = new Uint8Array(width * height);
      for (let i = 0; i < matte.length; i++) if ((i * 7) % 5 === 0) matte[i] = 255;
      for (const subject of [null, matte, new Uint8Array(width * height)]) {
        const want = oracleSubjectRim(data, width, height, subject);
        for (let turn = 0; turn < 2; turn++) expect(Buffer.from(generalImageSubjectRim(data, width, height, subject)).equals(Buffer.from(want)), `${name} turn ${turn}`).toBe(true);
      }
    }
  });

  it('a second review turn on the same source buffer computes the null-subject rim 0 times; a mutated or new buffer recomputes', () => {
    const width = 160, height = 120;
    const before: Raster = { width, height, data: image(width, height, (x, y, next) => [(x * 3 + y) % 256, (y * 5) % 256, Math.floor(next() * 40) + (x > 60 && x < 100 ? 150 : 20), 255]) };
    const after: Raster = { width, height, data: before.data.slice() };
    for (let y = 40; y < 70; y++) for (let x = 50; x < 90; x++) after.data.set([10, 200, 10, 255], (y * width + x) * 4);
    const review = () => JSON.stringify(rankCropsWithOptions(before, after, [], 4, {}));
    const start = { ...subjectRimStats };
    const first = review();
    const computedFirst = subjectRimStats.computed - start.computed;
    expect(computedFirst).toBeGreaterThan(0);
    const mid = { ...subjectRimStats };
    const second = review();
    expect(subjectRimStats.computed - mid.computed).toBe(0);
    expect(subjectRimStats.memoHits - mid.memoHits).toBeGreaterThan(0);
    expect(second).toBe(first);

    // The memo hands out copies: scribbling on a returned rim does not change the next one.
    const handed = generalImageSubjectRim(before.data, width, height, null);
    handed.fill(1);
    expect(Buffer.from(generalImageSubjectRim(before.data, width, height, null)).equals(Buffer.from(oracleSubjectRim(before.data, width, height, null)))).toBe(true);

    // In-place mutation of the same buffer misses and recomputes the right rim.
    before.data[(60 * width + 30) * 4] ^= 0xff;
    let c = subjectRimStats.computed;
    const mutated = generalImageSubjectRim(before.data, width, height, null);
    expect(subjectRimStats.computed - c).toBe(1);
    expect(Buffer.from(mutated).equals(Buffer.from(oracleSubjectRim(before.data, width, height, null)))).toBe(true);

    // A different buffer with equal bytes, and the same buffer read at another size, both recompute.
    c = subjectRimStats.computed;
    generalImageSubjectRim(before.data.slice(), width, height, null);
    expect(subjectRimStats.computed - c).toBe(1);
    c = subjectRimStats.computed;
    const reshaped = generalImageSubjectRim(before.data, height, width, null);
    expect(subjectRimStats.computed - c).toBe(1);
    expect(Buffer.from(reshaped).equals(Buffer.from(oracleSubjectRim(before.data, height, width, null)))).toBe(true);

    // Unaligned views (byteOffset not a multiple of 4) take the byte compare and still hit and miss correctly.
    const backing = new Uint8Array(width * height * 4 + 1);
    backing.set(before.data, 1);
    const view = backing.subarray(1);
    generalImageSubjectRim(view, width, height, null);
    c = subjectRimStats.computed;
    generalImageSubjectRim(view, width, height, null);
    expect(subjectRimStats.computed - c).toBe(0);
    view[view.length - 2] ^= 1;
    const changed = generalImageSubjectRim(view, width, height, null);
    expect(subjectRimStats.computed - c).toBe(1);
    expect(Buffer.from(changed).equals(Buffer.from(oracleSubjectRim(view, width, height, null)))).toBe(true);
  });
});
