import { describe, expect, it } from 'vitest';
import type { Doubt, Layer } from '@/lib/automation/generalImage/layerProgramTypes';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';

// The w11-sneaker shape: the first-pass competition renders donor, LaMa and the measured removal over the whole
// sticker, the critic then reports a ghost covering the whole target. A donor touch-up over the donor draft would
// only repeat the competition, so the finding goes straight to the one regional call.
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const ghost: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'edit-effect', about: 'what', from: 'review', gating: true,
  repairable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 }, note: 'A faint ring of the sticker remains.' };
const plan = { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the sticker.' }], summary: 'Remove the sticker.' };

async function run(removalCompetition: boolean, imageServicesAllowed = true) {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const tone = 120 + (i * 7) % 31;
    f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
  }
  let paid = 0;
  const local: string[] = [];
  let attempts: string[] = [];
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the red sticker.',
    imageServicesAllowed,
    competitionConfig: { enabledKinds: { removal: removalCompetition } },
    scene: { ...f.flowInput.scene, parts: [{ id: 's1', kind: 'mark', label: 'sticker', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    onProgram: program => { attempts = program.attempts.map(item => `${item.rung}/${item.outcome}`); },
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
    review: async () => (paid === 0 ? { state: 'partial', doubts: [ghost] } : { state: 'clean', doubts: [] }),
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      const isPaid = 'generative' in operation;
      if (isPaid) paid++;
      else local.push(JSON.stringify(operation));
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        if (!mask[at]) continue;
        const tone = isPaid ? 124 : 120 + (at * 7) % 31;
        data.set([tone, tone + 3, tone - 5, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  const outcome = await runLayerProgramFlow(input);
  return { outcome, paid, local, attempts };
}

describe('whole-target finding after the first-pass competition', () => {
  it('skips the donor touch-up over the donor draft and makes the one regional call', async () => {
    const { paid, attempts, local } = await run(true);
    expect(local.some(op => op.includes('lama')), local.join('\n')).toBe(true);
    // The regional call is the finding's first rung; whatever the comparison keeps, no touch-up ran before it.
    expect(attempts[0], attempts.join(',')).toMatch(/^source:generative\//);
    expect(paid).toBe(1);
  });

  it('still tries the free touch-up first when the first pass did not compete', async () => {
    const { paid, attempts } = await run(false);
    expect(attempts[0], attempts.join(',')).toMatch(/^host:touch-up-over\//);
    expect(attempts.findIndex(item => item.startsWith('source:generative/'))).toBeGreaterThan(0);
    expect(paid).toBe(1);
  });

  it('makes no paid call without image-service consent', async () => {
    const { paid, attempts } = await run(true, false);
    expect(paid).toBe(0);
    expect(attempts.some(item => item.startsWith('source:generative/')), attempts.join(',')).toBe(false);
  });
});
