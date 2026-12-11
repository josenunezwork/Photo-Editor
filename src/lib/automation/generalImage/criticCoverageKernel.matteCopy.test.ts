import { describe, expect, it } from 'vitest';
import { criticKernelReductionStats, rankCrops, resolveMatteMasks, sampleResolvedMatteBuffer } from './criticCoverageKernel';
import type { PixelRect, Raster, ResolvedMatte } from './layerProgramTypes';

// Synthetic pixels only. The ranker's matte pass now picks each buffer's layout once and walks rows directly;
// its outputs must equal main's per-pixel `sampleResolvedMatteBuffer` pass, copied here verbatim as the oracle.

function oracle(mattes: readonly { matte: ResolvedMatte }[], width: number, height: number) {
  const N = width * height;
  const insideAnyMatte = new Uint8Array(N);
  const combinedBand = new Uint8Array(N);
  const layerIndexAt = new Int16Array(N).fill(-1);
  let anyBand = false;
  const strongAlpha: Uint8Array[] = [];
  for (let m = 0; m < mattes.length; m += 1) {
    const { matte } = mattes[m]!;
    const x0 = Math.max(0, matte.roi.x);
    const y0 = Math.max(0, matte.roi.y);
    const x1 = Math.min(width, matte.roi.x + matte.roi.width);
    const y1 = Math.min(height, matte.roi.y + matte.roi.height);
    const rw = Math.max(0, x1 - x0);
    const active = new Uint8Array(rw * Math.max(0, y1 - y0));
    strongAlpha.push(active);
    for (let y = y0; y < y1; y += 1) {
      const row = y * width;
      for (let x = x0; x < x1; x += 1) {
        const a = sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height);
        const b = sampleResolvedMatteBuffer(matte.band, matte.roi, x, y, width, height);
        if (a > 0) {
          insideAnyMatte[row + x] = 1;
          layerIndexAt[row + x] = m;
        }
        if (a >= 128) active[(y - y0) * rw + (x - x0)] = 1;
        if (b > 0) {
          combinedBand[row + x] = 1;
          anyBand = true;
        }
      }
    }
  }
  return { insideAnyMatte, combinedBand, layerIndexAt, anyBand, strongAlpha };
}

let seed = 12345;
function rand(): number {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 4294967296;
}
type Layout = 'roi' | 'full' | 'neither' | 'empty';
function buffer(layout: Layout, roi: PixelRect, width: number, height: number, sparse: boolean): Uint8Array {
  const len = layout === 'roi' ? roi.width * roi.height : layout === 'full' ? width * height : layout === 'empty' ? 0 : width * height + 7;
  const out = new Uint8Array(Math.max(0, len));
  for (let i = 0; i < out.length; i += 1) {
    const r = rand();
    out[i] = sparse ? (r < 0.3 ? 0 : r < 0.6 ? 200 : Math.floor(r * 255)) : Math.floor(r * 256);
  }
  return out;
}
function matte(roi: PixelRect, alpha: Layout, band: Layout, width: number, height: number): { layerId: string; matte: ResolvedMatte } {
  return { layerId: 'L', matte: { roi, alpha: buffer(alpha, roi, width, height, true), band: buffer(band, roi, width, height, true), reliable: true } };
}
function same(mattes: { matte: ResolvedMatte }[], width: number, height: number) {
  const got = resolveMatteMasks(mattes, width, height);
  const want = oracle(mattes, width, height);
  expect(got.anyBand).toBe(want.anyBand);
  expect(Array.from(got.insideAnyMatte)).toEqual(Array.from(want.insideAnyMatte));
  expect(Array.from(got.combinedBand)).toEqual(Array.from(want.combinedBand));
  expect(Array.from(got.layerIndexAt)).toEqual(Array.from(want.layerIndexAt));
  expect(got.strongAlpha.map((a) => Array.from(a))).toEqual(want.strongAlpha.map((a) => Array.from(a)));
}

const LAYOUTS: Layout[] = ['roi', 'full', 'neither', 'empty'];
const ROIS: Record<string, PixelRect> = {
  inside: { x: 5, y: 4, width: 11, height: 9 },
  negXY: { x: -6, y: -3, width: 14, height: 10 },
  pastRightBottom: { x: 20, y: 15, width: 12, height: 9 },
  wholeFrame: { x: 0, y: 0, width: 24, height: 18 },
  biggerThanFrame: { x: -2, y: -2, width: 30, height: 25 },
  whollyLeft: { x: -20, y: 2, width: 8, height: 5 },
  whollyBelow: { x: 3, y: 40, width: 6, height: 6 },
  emptyW: { x: 4, y: 4, width: 0, height: 6 },
  emptyH: { x: 4, y: 4, width: 6, height: 0 },
};

describe('resolveMatteMasks equals main\'s per-pixel matte pass', () => {
  it('every alpha x band layout over every ROI shape', () => {
    const W = 24, H = 18;
    for (const [name, roi] of Object.entries(ROIS)) {
      for (const a of LAYOUTS) for (const b of LAYOUTS) {
        try { same([matte(roi, a, b, W, H)], W, H); } catch (e) { throw new Error(`${name} alpha=${a} band=${b}: ${String(e)}`); }
      }
    }
  });

  it('ROI whose length equals the full frame (ROI-packed wins) and an ROI-length-0 buffer', () => {
    // ROI 6x4 = 24 = full-frame length of a 8x3 frame: ROI layout must be preferred, as main does.
    const roi = { x: 1, y: 0, width: 6, height: 4 };
    same([matte(roi, 'roi', 'full', 8, 3)], 8, 3);
    same([{ matte: { roi: { x: 0, y: 0, width: 0, height: 5 }, alpha: new Uint8Array(0), band: new Uint8Array(0), reliable: true } }], 4, 4);
  });

  it('1xN and Nx1 frames', () => {
    for (const [W, H] of [[1, 17], [17, 1], [1, 1]] as const) {
      for (const roi of [{ x: 0, y: 0, width: W, height: H }, { x: -1, y: -2, width: 3, height: 6 }, { x: 0, y: 3, width: 1, height: 4 }]) {
        for (const a of LAYOUTS) for (const b of LAYOUTS) same([matte(roi, a, b, W, H)], W, H);
      }
    }
  });

  it('several overlapping mattes keep last-writer layer order', () => {
    const W = 32, H = 20;
    for (let t = 0; t < 40; t += 1) {
      const mattes = Array.from({ length: 1 + Math.floor(rand() * 5) }, () => {
        const roi = { x: Math.floor(rand() * 40) - 8, y: Math.floor(rand() * 28) - 6, width: Math.floor(rand() * 20), height: Math.floor(rand() * 16) };
        return matte(roi, LAYOUTS[Math.floor(rand() * 4)]!, LAYOUTS[Math.floor(rand() * 4)]!, W, H);
      });
      same(mattes, W, H);
    }
    expect(resolveMatteMasks([matte(ROIS.inside!, 'roi', 'roi', 24, 18), matte(ROIS.inside!, 'full', 'full', 24, 18)], 24, 18).layerIndexAt.includes(1)).toBe(true);
  });
});

describe('the production rankCrops path reaches the direct matte pass', () => {
  it('once per matte per review', () => {
    const W = 64, H = 48;
    const before: Raster = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(200) };
    const after: Raster = { width: W, height: H, data: before.data.slice() };
    for (let y = 10; y < 30; y += 1) for (let x = 12; x < 40; x += 1) after.data[(y * W + x) * 4] = 20;
    const mattes = [matte({ x: 8, y: 6, width: 36, height: 28 }, 'roi', 'full', W, H), matte({ x: -4, y: 20, width: 30, height: 40 }, 'full', 'roi', W, H)];
    const before0 = criticKernelReductionStats.matteDirectPasses;
    rankCrops(before, after, mattes, 4);
    expect(criticKernelReductionStats.matteDirectPasses - before0).toBe(mattes.length);
  });
});
