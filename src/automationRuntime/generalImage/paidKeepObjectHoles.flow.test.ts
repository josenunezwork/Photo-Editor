import { expect, it } from 'vitest';
import type { Layer, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { paidRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';

// Live check 16 (mug): "keep the mug, spoon and plate exactly as they are". The plate's mask has holes where crumbs lie
// on it; the paid regional call's halo reached into them and painted grey plate over the crumbs. Live-shaped path: a
// SAM-found removal layer with a protect expression, a flat local draft the witness flags, and the pass-1 regional call.

const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, protect: { part: 'plate' },
  detail: 'none', source: { inpaint: 'lama' } };
const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
  queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'crumbs', count: 'all' as const } },
    { id: 'plate', query: { kind: 'find' as const, noun: 'white plate', count: 'one' as const } }],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the crumbs, keep the plate.' }], summary: 'Remove the crumbs.' };

// The plate sits 3 px below the target; a 3x3 crumb lies on it, so the plate's mask has a hole there.
const HOLE = { x: 44, y: 46, w: 3, h: 3 };
const plate = rect(30, 43, 34, 14);
for (let y = HOLE.y; y < HOLE.y + HOLE.h; y++) plate.fill(0, y * size.width + HOLE.x, y * size.width + HOLE.x + HOLE.w);
const inHole = (x: number, y: number) => x >= HOLE.x && x < HOLE.x + HOLE.w && y >= HOLE.y && y < HOLE.y + HOLE.h;

function setup() {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  const surround = (i: number) => 120 + (i * 7) % 31;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const x = i % size.width, y = Math.floor(i / size.width);
    if (inHole(x, y)) f.source.data.set([200, 170, 120, 255], i * 4);
    else if (plate[i]) f.source.data.set([235, 232, 228, 255], i * 4);
    else { const tone = surround(i); f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4); }
  }
  const original = f.source.data.slice();
  const calls = { paid: [] as Source[], trace: [] as RegionalRepairTraceEvent[] };
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the crumbs, keep the plate exactly as it is.',
    atlas: { ...f.flowInput.atlas, getMarkCore: () => null,
      getMask: (ref, grid, roi) => 'part' in ref && ref.part === 'plate' ? plate : f.flowInput.atlas.getMask(ref, grid, roi) },
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, ...(query.id === 's1' ? { unconfirmed: true as const } : {}),
      box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [
      { id: 's1', kind: 'object', label: 'crumbs', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } },
    ] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    onRegionalRepairTrace: event => { calls.trace.push(event); },
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
    review: async () => ({ state: calls.paid.length ? 'clean' : 'partial', doubts: [] }),
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      const paid = 'generative' in operation;
      if (paid) calls.paid.push(operation);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        // The provider (adversarially) repaints its whole crop as a grey surface; the local draft leaves a flat stain.
        if (paid) data.set([150, 150, 150, 255], (y * crop.width + x) * 4);
        else if (mask[at]) data.set([92, 70, 50, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  return { input, calls, original };
}

it('live-shaped: the paid regional zone never reaches into a hole of a kept object, and the crumb on the plate survives', async () => {
  const { input, calls, original } = setup();
  const outcome = await runLayerProgramFlow(input);
  // Reachability: the witness route admitted the regional call, so buildRemovalZone ran on this layer.
  expect(calls.trace).toContainEqual(expect.objectContaining({ route: 'witness', admitted: true, layerId: 's1' }));
  expect(calls.paid).toHaveLength(1);
  const zone = paidRemovalZone(calls.paid[0]!);
  expect(zone, 'the paid call carries a removal zone').toBeDefined();
  let zoneInHole = 0, protectInHole = 0, zoneNearHole = 0;
  for (let y = 0; y < zone!.roi.height; y++) for (let x = 0; x < zone!.roi.width; x++) {
    const fx = zone!.roi.x + x, fy = zone!.roi.y + y, j = y * zone!.roi.width + x;
    if (inHole(fx, fy)) { if (zone!.zone[j]) zoneInHole++; if (zone!.protect[j]) protectInHole++; }
    else if (fy >= 40 && fy < 43 && zone!.zone[j]) zoneNearHole++;
  }
  expect(zoneNearHole, 'the halo still covers the table between target and plate').toBeGreaterThan(0);
  expect(zoneInHole, 'no paid write inside the kept plate').toBe(0);
  expect(protectInHole, 'the soft zone keeps the hole').toBe(HOLE.w * HOLE.h);
  // The seam: the delivered pixels in the hole are the source's crumb, untouched.
  expect(outcome.status === 'completed' || outcome.status === 'cannot-meet').toBe(true);
  const raster = 'execution' in outcome ? outcome.execution?.raster : null;
  expect(raster).toBeTruthy();
  let changed = 0;
  for (let y = HOLE.y; y < HOLE.y + HOLE.h; y++) for (let x = HOLE.x; x < HOLE.x + HOLE.w; x++) {
    const i = (y * size.width + x) * 4;
    if (raster!.data[i] !== original[i] || raster!.data[i + 1] !== original[i + 1] || raster!.data[i + 2] !== original[i + 2]) changed++;
  }
  expect(changed, 'pixels changed on the kept plate').toBe(0);
});
