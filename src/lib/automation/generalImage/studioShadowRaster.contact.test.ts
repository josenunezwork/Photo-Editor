import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { parseLayerProgram } from './layerProgramContract';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { PartAtlas, Raster } from './layerProgramTypes';
import { runSource } from './sources';

/**
 * On a clipped white sweep the long cast fades, but the scene's contact-shadow band under a tall product must
 * still read as shadow. The band reaches further below the base (up to 18 working px) than the foot-contact AO
 * does (sigma at most 3.8 px), so a cast faded inside the band left pure-white pixels there (census A01: 340).
 */
const WIDTH = 400;
const HEIGHT = 420;
const TOP = 30;
const BOTTOM = 329;
const LEFT = 100;
const RIGHT = 299;
/** Same band as sceneModelBuilder's deriveContactShadowMask: 4.5% of product height, 3..18 px, below the box. */
const BAND = Math.max(3, Math.min(18, Math.round((BOTTOM - TOP + 1) * 0.045)));

function sweep(floor: number) {
  const raster: Raster = { width: WIDTH, height: HEIGHT, data: new Uint8Array(WIDTH * HEIGHT * 4) };
  const product = new Uint8Array(WIDTH * HEIGHT);
  for (let i = 0; i < WIDTH * HEIGHT; i++) raster.data.set([floor, floor, floor, 255], i * 4);
  for (let y = TOP; y <= BOTTOM; y++) {
    for (let x = LEFT; x <= RIGHT; x++) {
      product[y * WIDTH + x] = 255;
      raster.data.set([70, 74, 82, 255], (y * WIDTH + x) * 4);
    }
  }
  const parts: Record<string, Uint8Array> = {
    product, backdrop: new Uint8Array(WIDTH * HEIGHT).fill(255), neighbour: new Uint8Array(WIDTH * HEIGHT),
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
        const start = (roi.y + y) * WIDTH + roi.x;
        out.set(mask.subarray(start, start + roi.width), y * roi.width);
      }
      return out;
    },
  };
  const program = parseLayerProgram({
    programId: 'studio-shadow-contact', sourceSha256: 'd'.repeat(64), steerEpoch: 0,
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

/** Pixels in the contact band (rows below the box, under product columns) left at the sweep's own value. */
function untouchedInBand(before: Raster, after: Raster) {
  let untouched = 0, darkest = 0;
  for (let y = BOTTOM + 1; y <= BOTTOM + BAND - 1; y++) {
    for (let x = LEFT; x <= RIGHT; x++) {
      const p = (y * WIDTH + x) * 4;
      const drop = Math.max(before.data[p]! - after.data[p]!, before.data[p + 1]! - after.data[p + 1]!,
        before.data[p + 2]! - after.data[p + 2]!);
      if (drop === 0) untouched++;
      darkest = Math.max(darkest, drop);
    }
  }
  return { untouched, darkest };
}

describe('studio shadow contact band on a clipped white sweep', () => {
  it.each([0.4, 0.5])('shades every contact-band pixel under a tall product at strength %s', async strength => {
    const { shot, outputs } = await render(255, strength);
    for (const [after, grid] of outputs) {
      const band = untouchedInBand(shot.raster, after);
      expect(band.untouched, grid).toBe(0);
      expect(band.darkest, grid).toBeGreaterThanOrEqual(12);
      // The long cast stays faded well past the band.
      for (let y = BOTTOM + 3 * BAND; y < Math.min(HEIGHT, BOTTOM + 3 * BAND + 20); y++) {
        for (let x = LEFT; x <= RIGHT; x++) expect(after.data[(y * WIDTH + x) * 4], `${grid} row ${y}`).toBe(255);
      }
      for (let i = 0; i < WIDTH * HEIGHT; i++) {
        if (!shot.parts.product![i]) continue;
        expect(after.data.subarray(i * 4, i * 4 + 4)).toEqual(shot.raster.data.subarray(i * 4, i * 4 + 4));
      }
    }
  });
});
