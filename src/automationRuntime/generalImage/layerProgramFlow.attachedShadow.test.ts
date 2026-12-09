import { expect, it } from 'vitest';
import type { Layer, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { paidMarkSourceScope } from '@/lib/automation/generalImage/paidMarkFootprint';
import type { SceneModel } from '@/lib/automation/generalImage/sceneModelTypes';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';

// The cast shadow the scene model measured attached to a removal target joins the paid removal zone, so the one
// regional call replaces the shadow with the object instead of leaving it floating on the surface.

const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'lama' } };
const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
  queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'white charging cable', count: 'one' as const } }],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };
// Rows 70–74: further below the cable (rows 30–39) than the zone's halo and relight band reach (to row 64).
const shadow = rect(40, 70, 16, 5);

function setup(sceneModel: LayerProgramFlowInput['sceneModel']) {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  const surround = (i: number) => 120 + (i * 7) % 31;
  for (let i = 0; i < mask.length; i++) if (!mask[i]) f.source.data.set([surround(i), surround(i) + 3, surround(i) - 5, 255], i * 4);
  const paid: Source[] = [];
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    sceneModel,
    atlas: { ...f.flowInput.atlas, getMarkCore: () => null },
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
      if ('generative' in operation) paid.push(operation);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (mask[at]) data.set('generative' in operation ? [surround(at), surround(at) + 3, surround(at) - 5, 255] : [92, 70, 50, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  return { input, paid };
}

const zoneAt = (source: Source | undefined, x: number, y: number) => {
  const scope = source ? paidMarkSourceScope(source) : undefined;
  if (!scope) return -1;
  const zx = x - scope.roi.x, zy = y - scope.roi.y;
  return zx < 0 || zy < 0 || zx >= scope.roi.width || zy >= scope.roi.height ? 0 : scope.alpha[zy * scope.roi.width + zx]!;
};

it('the attached cast shadow of a removal target joins the paid removal zone', async () => {
  const model = { getAttachedShadow: (name: string) => name === 's1' ? shadow : null } as unknown as SceneModel;
  const { input, paid } = setup(model);
  await runLayerProgramFlow(input);
  expect(paid).toHaveLength(1);
  expect(zoneAt(paid[0], 48, 72), 'a shadow pixel').toBe(255);
});

it('without an attached shadow (or one on another grid) the zone stays around the target', async () => {
  for (const model of [null, { getAttachedShadow: () => new Uint8Array(10).fill(255) } as unknown as SceneModel]) {
    const { input, paid } = setup(model);
    await runLayerProgramFlow(input);
    expect(paid).toHaveLength(1);
    expect(zoneAt(paid[0], 48, 72)).toBe(0);
  }
});
