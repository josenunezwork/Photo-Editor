import { expect, it } from 'vitest';
import type { Layer, Raster, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { withContainmentFence } from '@/lib/automation/generalImage/matteWriteScope';
import { paidMarkSourceScope } from '@/lib/automation/generalImage/paidMarkFootprint';
import type { SceneModel } from '@/lib/automation/generalImage/sceneModelTypes';
import { runLayerProgramFlow, type LayerProgramFlowInput, type LayerProgramFlowOutcome } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';

// The paid regional layer writes over its whole removal zone (core and any attached shadow, halo, relight band, minus
// protected pixels), not only over the target matte's own write scope. Clipping it to the matte's scope left a straight
// edge where the plug's shadow crossed the planner's box hint (live check 10, watch L4–L7).

// The plug's cast shadow, rows 62–66: far past the box hint (rows 26–43); the scene model attaches it to the target.
const shadow = rect(40, 62, 16, 5);
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'lama' } };
const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
  queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'white charging cable', count: 'one' as const } }],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };
/** The provider relights the surround a little: the source tone lifted by 6. */
const RELIT = 6;

function setup(protectedPixel?: number) {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  const surround = (i: number) => 120 + (i * 7) % 31;
  for (let i = 0; i < mask.length; i++) if (!mask[i]) f.source.data.set([surround(i), surround(i) + 3, surround(i) - 5, 255], i * 4);
  const paid: Source[] = [];
  const permission = protectedPixel === undefined ? null : new Uint8Array(mask.length).fill(255);
  if (permission) permission[protectedPixel!] = 0;
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    sceneModel: { getAttachedShadow: (name: string) => name === 's1' ? shadow : null } as unknown as SceneModel,
    // A text find with a `near` box: its write scope is that box, a hint (sceneModelBuilder.makeWriteScope), here 4 px
    // around the cable. A paid zone may cross a hint; a containment fence is covered in layerProgramFlow.test ('query fence').
    atlas: { ...f.flowInput.atlas, getMarkCore: () => null,
      getWriteScope: ref => 'part' in ref && ref.part === 's1' ? withContainmentFence((_grid, roi) => {
        const allowed = new Uint8Array(roi.width * roi.height);
        for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
          const gx = roi.x + x, gy = roi.y + y;
          if (gx >= 28 && gx < 68 && gy >= 26 && gy < 44) allowed[y * roi.width + x] = 255;
        }
        return allowed;
      }, null) : undefined },
    ...(permission ? { writePermissionMask: { alpha: permission, size } } : {}),
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, unconfirmed: true as const, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [
      { id: 's1', kind: 'object', label: 'cable', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } }] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    review: async () => ({ state: 'clean', doubts: [] }),
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      const isPaid = 'generative' in operation;
      if (isPaid) paid.push(operation);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        // The provider relights its whole crop; the local draft leaves a flat silhouette the witness flags.
        if (isPaid) { const t = surround(at) + (mask[at] ? 0 : RELIT); data.set([t, t + 3, t - 5, 255], (y * crop.width + x) * 4); }
        else if (mask[at]) data.set([92, 70, 50, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  return { input, paid, source: f.source };
}

const finalRaster = (outcome: LayerProgramFlowOutcome): Raster | null => 'execution' in outcome ? outcome.execution?.raster ?? null : null;
const pixel = (raster: Raster, x: number, y: number) => [...raster.data.subarray((y * size.width + x) * 4, (y * size.width + x) * 4 + 4)];
const inZone = (source: Source, x: number, y: number) => {
  const scope = paidMarkSourceScope(source)!;
  const zx = x - scope.roi.x, zy = y - scope.roi.y;
  return zx >= 0 && zy >= 0 && zx < scope.roi.width && zy < scope.roi.height && scope.alpha[zy * scope.roi.width + zx]! > 0;
};

it('the paid layer writes the halo, relight band and attached shadow inside its removal zone, past the box hint', async () => {
  const { input, paid } = setup();
  const outcome = await runLayerProgramFlow(input);
  expect(paid).toHaveLength(1);
  const raster = finalRaster(outcome);
  expect(raster, outcome.status).not.toBeNull();
  // The paid patch won: the matte holds its surface, not the local flat silhouette.
  expect(pixel(raster!, 48, 35)).not.toEqual([92, 70, 50, 255]);
  for (const [x, y] of [[48, 44], [48, 50], [48, 56], [48, 64]] as const) {
    expect(inZone(paid[0]!, x, y), `(${x},${y}) is in the registered zone`).toBe(true);
    const t = 120 + ((y * size.width + x) * 7) % 31 + RELIT;
    expect(pixel(raster!, x, y), `(${x},${y}) carries the paid pixels`).toEqual([t, t + 3, t - 5, 255]);
  }
});

it('pixels outside the zone, and a pixel the person did not permit, keep the source', async () => {
  const protectedAt = 50 * size.width + 48;
  const { input, paid, source } = setup(protectedAt);
  const outcome = await runLayerProgramFlow(input);
  expect(paid).toHaveLength(1);
  const raster = finalRaster(outcome)!;
  expect(inZone(paid[0]!, 48, 50)).toBe(false);
  for (let i = 0; i < size.width * size.height; i++) {
    const x = i % size.width, y = Math.floor(i / size.width);
    if (inZone(paid[0]!, x, y)) continue;
    expect(pixel(raster, x, y), `(${x},${y}) outside the zone`).toEqual(pixel(source, x, y));
  }
});
