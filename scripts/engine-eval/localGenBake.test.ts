import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  composeFill, cropRaster, fillMatte, inpaintRegions, matteMask, matteWeight, startInpaintWorker, summarizeBake,
  type BakeRow, type Inpainter,
} from './localGenBake';
import { scoreTruth } from './oracleBudgetMetrics';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';

const scratch: string[] = [];
afterAll(async () => { await Promise.all(scratch.map(directory => rm(directory, { recursive: true, force: true }))); });

const SIZE = 96;
const inMark = (x: number, y: number) => x >= 40 && x < 56 && y >= 40 && y < 56;

function raster(paint: (x: number, y: number) => [number, number, number]): Raster {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) data.set([...paint(x, y), 255], (y * SIZE + x) * 4);
  }
  return { width: SIZE, height: SIZE, data };
}

const clean = raster(() => [120, 140, 160]);
const marked = raster((x, y) => inMark(x, y) ? [230, 20, 30] : [120, 140, 160]);
const ink = raster((x, y) => inMark(x, y) ? [255, 255, 255] : [0, 0, 0]);
const noShadow = raster(() => [0, 0, 0]);
const roi = { x: 32, y: 32, width: 32, height: 32 };
const matte: ResolvedMatte = {
  roi, reliable: true, band: new Uint8Array(roi.width * roi.height),
  alpha: Uint8Array.from({ length: roi.width * roi.height }, (_, i) => {
    const x = roi.x + (i % roi.width), y = roi.y + Math.floor(i / roi.width);
    return x >= 38 && x < 58 && y >= 38 && y < 58 ? 255 : 0;
  }),
};

describe('localGenBake regions and compositing', () => {
  it('hands the model one crop that holds the whole dilated matte with context', () => {
    const mask = matteMask(matte, SIZE, SIZE);
    const regions = inpaintRegions(mask, SIZE, SIZE, { context: 0.25, minSide: 32, dilate: 2, maxSide: 768, sparse: 0.15 });
    expect(regions).toHaveLength(1);
    const { box, hole } = regions[0]!;
    expect(box.x).toBeLessThanOrEqual(38 - 2);
    expect(box.x + box.width).toBeGreaterThanOrEqual(58 + 2);
    // Every matte pixel is a hole pixel; the dilation adds a ring around it.
    for (let y = 38; y < 58; y++) for (let x = 38; x < 58; x++) expect(hole[(y - box.y) * box.width + x - box.x]).toBe(255);
    expect(hole[(36 - box.y) * box.width + 36 - box.x]).toBe(255);
    expect(hole.filter(Boolean).length).toBe(24 * 24);
  });

  it('splits a long sparse mask into tiles that still cover every mask pixel', () => {
    const width = 1200, height = 200;
    const mask = new Uint8Array(width * height);
    for (const x of [10, 400, 800, 1190]) mask[100 * width + x] = 255;
    const regions = inpaintRegions(mask, width, height, { context: 0.25, minSide: 64, dilate: 1, maxSide: 256, sparse: 0.15 });
    expect(regions.length).toBe(4);
    for (const x of [10, 400, 800, 1190]) {
      expect(regions.some(({ box, hole }) => x >= box.x && x < box.x + box.width
        && hole[(100 - box.y) * box.width + x - box.x] === 255)).toBe(true);
    }
  });

  it('never writes a pixel where the matte weight is zero', () => {
    const box = { x: 20, y: 20, width: 56, height: 56 };
    const noise = cropRaster(raster((x, y) => [(x * 37) % 256, (y * 91) % 256, (x + y) % 256]), box);
    const result = composeFill(marked, box, noise, matteWeight(matte, SIZE, SIZE));
    const weight = matteWeight(matte, SIZE, SIZE);
    let outside = 0, inside = 0;
    for (let i = 0; i < SIZE * SIZE; i++) {
      const same = [0, 1, 2, 3].every(c => result.data[i * 4 + c] === marked.data[i * 4 + c]);
      if (!weight[i]) outside += Number(!same); else inside += Number(!same);
    }
    expect(outside).toBe(0);
    expect(inside).toBeGreaterThan(0);
  });

  it('scores a fill that restores the planted background at zero truth loss, and a bad one above the screen', async () => {
    const perfect: Inpainter = async rgb => ({ fill: { ...rgb, data: rgb.data.map((v, i) => [120, 140, 160, 255][i % 4]!) }, seconds: 0, peakRssMiB: 0 });
    const good = await fillMatte(marked, matteMask(matte, SIZE, SIZE), matteWeight(matte, SIZE, SIZE), perfect);
    expect(scoreTruth(clean, marked, good.result, ink, noShadow, roi).loss).toBe(0);
    const identity: Inpainter = async rgb => ({ fill: rgb, seconds: 0, peakRssMiB: 0 });
    const bad = await fillMatte(marked, matteMask(matte, SIZE, SIZE), matteWeight(matte, SIZE, SIZE), identity);
    expect(scoreTruth(clean, marked, bad.result, ink, noShadow, roi).loss).toBeGreaterThan(5);
  });

  it('runs the Python worker end to end with the weightless flat model', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'localgen-'));
    scratch.push(directory);
    const worker = startInpaintWorker(resolveIsolatedPython(), 'flat', null, 'cpu', directory);
    try {
      await worker.ready;
      const filled = await fillMatte(marked, matteMask(matte, SIZE, SIZE), matteWeight(matte, SIZE, SIZE), worker.inpaint);
      expect(filled.regions).toBe(1);
      expect(scoreTruth(clean, marked, filled.result, ink, noShadow, roi).loss).toBe(0);
    } finally {
      worker.close();
    }
  }, 30_000);

  it('summarises rescues, gains and witness misses against the best existing draft', () => {
    const row = (id: string, loss: number, bestExisting: number | null, escalate: boolean): BakeRow => ({
      id, group: 'g', grid: 'native', loss, ink: loss, shadow: null, bestExisting, mainLoss: bestExisting,
      escalate, witness: '', seconds: 1, peakRssMiB: 100,
    });
    const summary = summarizeBake([row('a', 3, 12, false), row('b', 9, 4, false), row('c', 4, 4.2, true), row('d', 6, null, true)]);
    expect(summary).toMatchObject({
      cases: 4, withinVisible: 2, existingWithinVisible: 2, rescued: 1, improvedVsBest: 2, worseVsBest: 1,
      witnessClean: 2, witnessCleanButVisible: 1,
    });
    expect(summary.meanPoolWithNew).toBeCloseTo((3 + 4 + 4 + 6) / 4);
  });
});
