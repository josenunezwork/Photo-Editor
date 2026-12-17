import { expect, it } from 'vitest';
import type { Doubt, Layer } from '@/lib/automation/generalImage/layerProgramTypes';
import { runLayerProgramFlow } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';

// Synthetic pixels only, judged by the real comparison. The removal matte `s1` holds a dark cable on a 96 x 96 photo.
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const plan = { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };
const surface: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, repairable: true,
  note: 'dark ghost where the cable lay' };
const textured = (i: number) => 120 + (i * 7) % 31;

/** The paid service hands the crop back with the cable still there, re-encoded a few levels off. */
async function run(mayRetry: boolean | undefined) {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  for (let i = 0; i < mask.length; i++) {
    const tone = textured(i);
    f.source.data.set(mask[i] ? [18, 28, 28, 255] : [tone, tone + 3, tone - 5, 255], i * 4);
  }
  let paidCalls = 0;
  const outcome = await runLayerProgramFlow({
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [{ id: 's1', kind: 'mark', label: 'cable', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    ...(mayRetry === undefined ? {} : { maySendAnotherPaidCall: () => mayRetry }),
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
    review: async () => ({ state: 'partial', doubts: [surface] }),
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      const paid = 'generative' in operation;
      if (paid) paidCalls++;
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (!mask[at]) continue;
        const v = textured(at);
        data.set(paid ? [23, 33, 33, 255] : [v, v + 3, v - 5, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  });
  const raster = 'execution' in outcome ? outcome.execution?.raster : undefined;
  let cable = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] && raster && raster.data[i * 4]! < 60) cable++;
  return { paidCalls, cable, delivered: raster !== undefined,
    reasons: outcome.program?.attempts.filter(item => item.rung === 'source:generative').map(item => `${item.outcome}: ${item.reason ?? ''}`) };
}

it('records a reply that kept the object as a failed removal and delivers the local draft', async () => {
  const result = await run(undefined);
  expect(result).toMatchObject({ paidCalls: 1, delivered: true, cable: 0,
    reasons: ['superseded: The paid image came back with the object still in place.'] });
});

it('an unchanged reply opens no paid call of its own: the host gate and the one-retry limit still decide', async () => {
  expect((await run(false)).paidCalls).toBe(1);
  expect((await run(true)).paidCalls).toBe(2);
});
