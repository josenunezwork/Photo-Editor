import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { parseLayerProgram } from './layerProgramContract';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { PartAtlas, Raster } from './layerProgramTypes';
import { runSource } from './sources';

/**
 * A clipped white sweep keeps a readable foot contact but no long cast shadow. Photographed shadows on
 * blown-out floors are faint; the cast was over-dark there after the high-key headroom ramp was removed.
 */
const SIZE = 140;
const BASE_ROW = 88;
const LEFT = 35;
const RIGHT = 105;

function sweep(floor: number) {
  const raster: Raster = { width: SIZE, height: SIZE, data: new Uint8Array(SIZE * SIZE * 4) };
  const product = new Uint8Array(SIZE * SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) raster.data.set([floor, floor, floor, 255], i * 4);
  for (let y = 25; y <= BASE_ROW; y++) {
    for (let x = LEFT; x <= RIGHT; x++) {
      const i = y * SIZE + x;
      product[i] = 255;
      // The lowest strip of hardware is the floor's own colour.
      if (y < BASE_ROW - 1) raster.data.set([75, 80, 90, 255], i * 4);
    }
  }
  const parts: Record<string, Uint8Array> = {
    product, backdrop: new Uint8Array(SIZE * SIZE).fill(255), neighbour: new Uint8Array(SIZE * SIZE),
  };
  return { raster, parts };
}

async function render(floor: number, strength: number) {
  const shot = sweep(floor);
  const atlas: PartAtlas = {
    workingSize: shot.raster, nativeSize: shot.raster,
    isReliable: ref => 'part' in ref && ref.part in shot.parts,
    listParts: () => Object.keys(shot.parts), listPicks: () => [],
    getMask(ref, _grid, roi) {
      if (!('part' in ref)) return null;
      const mask = shot.parts[ref.part];
      if (!mask || !roi) return mask ?? null;
      const out = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const start = (roi.y + y) * SIZE + roi.x;
        out.set(mask.subarray(start, start + roi.width), y * roi.width);
      }
      return out;
    },
  };
  const program = parseLayerProgram({
    programId: 'studio-shadow-regress', sourceSha256: 'c'.repeat(64), steerEpoch: 0,
    pre: [{
      id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, protect: { part: 'neighbour' },
      source: { op: 'studio-shadow', params: { light: 'top-front', strength } }, detail: 'none',
    }],
    reframe: null, post: [], intent: [], queries: [], attempts: [],
  })!;
  const draft = await executeLayerProgram({
    program, atlas, workingSource: shot.raster, target: 'preview',
    resolveMatte: adaptResolveMatteForRunner(), runSource, cache: createLayerRenderCache(),
  });
  const kept = renderLayerProgramPublication(shot.raster, buildLayerProgramOperationRaster(draft).programSteps!).after;
  return { shot, outputs: [[draft.raster, 'preview'], [kept, 'native Keep']] as const };
}

function band(before: Raster, after: Raster, top: number, bottom: number) {
  let changed = 0, strong = 0, maxDrop = 0;
  for (let y = top; y <= bottom; y++) {
    for (let x = LEFT; x <= RIGHT; x++) {
      const p = (y * SIZE + x) * 4;
      const drop = Math.max(before.data[p]! - after.data[p]!, before.data[p + 1]! - after.data[p + 1]!,
        before.data[p + 2]! - after.data[p + 2]!);
      if (drop > 0) changed++;
      if (drop >= 8) strong++;
      maxDrop = Math.max(maxDrop, drop);
    }
  }
  return { changed, strong, maxDrop };
}

describe('studio shadow on a clipped white sweep', () => {
  it.each([0.4, 0.5])('keeps a readable foot contact and drops the long cast at strength %s', async strength => {
    const { shot, outputs } = await render(255, strength);
    for (const [after, grid] of outputs) {
      // Measured on main before the change: contact max drop 35 / 44, far band 137 / 199 changed pixels.
      const contact = band(shot.raster, after, BASE_ROW + 1, BASE_ROW + 6);
      expect(contact.maxDrop, grid).toBeGreaterThanOrEqual(12);
      expect(contact.strong, grid).toBeGreaterThanOrEqual(100);
      expect(band(shot.raster, after, BASE_ROW + 12, BASE_ROW + 32).changed, grid).toBe(0);
      for (let i = 0; i < SIZE * SIZE; i++) {
        if (!shot.parts.product![i]) continue;
        expect(after.data.subarray(i * 4, i * 4 + 4)).toEqual(shot.raster.data.subarray(i * 4, i * 4 + 4));
      }
    }
  });

  /** Recorded on main 215a76390f before the change: floors below the clip keep their output byte for byte. */
  const unchanged: Record<number, string> = {
    250: '22d057b52c4d4df6622006aba8c9142cdbf30183460d4bd4ad4dff660113d28c',
    160: 'e98ce48e7a8e378b33ee81820d3a2b6e2388019fd8829c68ad241704724268cf',
  };
  it.each([250, 160])('leaves a %s sweep byte-identical', async floor => {
    const hash = createHash('sha256');
    for (const strength of [0.4, 0.5, 1]) {
      const { outputs } = await render(floor, strength);
      for (const [after] of outputs) hash.update(after.data);
    }
    expect(`${floor}=${hash.digest('hex')}`).toBe(`${floor}=${unchanged[floor]}`);
  });
});
