import { describe, expect, it } from 'vitest';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { generalImageDiagnostic } from './generalImageDiagnostic';

const GOAL = 'Remove the white charging cable from kitchen-photo.png';

const view = {
  taskId: 'general-image-1765000000000-abc', phase: 'partial', startedAt: 1, deadlineAt: 2, modelCalls: 4, modelCostMicros: 9_000,
  imageCostMicros: 45_000, modelReceipts: [], goal: GOAL,
  imageReceipts: [{ chargedMicros: 45_000, reservedMicros: 150_000, costStatus: 'reported' }],
  regionalRepairTrace: [
    { route: 'review-finding', layerId: 'remove-cable', admitted: true, gate: null, reason: `Admitted for ${GOAL}`, stage: 'finding', witness: 'escalate: halo' },
    { route: 'review-finding', layerId: 'remove-cable', admitted: false, gate: null, reason: 'Local draft kept.', stage: 'comparison' },
    { route: 'followup', layerId: 'remove-cable', admitted: false, gate: 'spent', reason: 'Already paid for this layer.' },
    { route: 'product-cover', layerId: 'remove-cable', admitted: false, gate: null, reason: 'Paid vs local: local.', stage: 'comparison',
      coverCheck: { check: 'lettering-left', numbers: { kept: 40, ink: 1000, keptShare: 0.04, maxKeptShare: 0.02 } } },
  ],
  workerSourceOutcomes: [{ kind: 'inpaint:lama', refused: false, removalMethod: 3, summary: `LaMa filled ${GOAL}` }],
  fringeGrowth: [{ id: 'cable', grownPx: 4, ringResidueBefore: 30, ringResidueAfter: 3 }],
  layerProgram: { attempts: [
    { attemptId: 'a1', layerId: 'remove-cable', rung: 'pass-1', sourceKind: 'inpaint:lama', outcome: 'applied', reason: GOAL },
    { attemptId: 'a2', layerId: 'remove-cable', rung: 'regional-paid', sourceKind: 'generative', outcome: 'superseded', costMicros: 45_000 },
  ] },
  candidates: [{ pixels: { width: 1536, height: 1024, rgbaBase64: 'AAAA' } }],
} as unknown as GeneralImageTaskView;

describe('support diagnostic', () => {
  it('records the regional paid repair: whether a call was made, kept or discarded and which gate refused it', () => {
    const receipt = generalImageDiagnostic(view);
    expect(receipt.regionalRepairTrace).toEqual([
      { route: 'review-finding', admitted: true, gate: null, stage: 'finding' },
      { route: 'review-finding', admitted: false, gate: null, stage: 'comparison' },
      { route: 'followup', admitted: false, gate: 'spent', stage: null },
      { route: 'product-cover', admitted: false, gate: null, stage: 'comparison',
        coverCheck: { check: 'lettering-left', numbers: { kept: 40, ink: 1000, keptShare: 0.04, maxKeptShare: 0.02 } } },
    ]);
    expect(receipt.workerSourceOutcomes).toEqual([{ kind: 'inpaint:lama', refused: false, removalMethod: 3 }]);
    expect(receipt.fringeGrowthCount).toBe(1);
    expect(receipt.programAttempts).toEqual([
      { rung: 'pass-1', sourceKind: 'inpaint:lama', outcome: 'applied', costMicros: null },
      { rung: 'regional-paid', sourceKind: 'generative', outcome: 'superseded', costMicros: 45_000 },
    ]);
  });

  it('carries no request words, file names, layer names or pixels', () => {
    const text = JSON.stringify(generalImageDiagnostic(view));
    for (const leak of ['charging', 'kitchen', '.png', 'remove-cable', 'AAAA', 'Admitted', 'LaMa filled']) expect(text).not.toContain(leak);
  });

  it('keeps the earlier fields and writes empty telemetry for a task without a LayerProgram', () => {
    const receipt = generalImageDiagnostic({ ...view, regionalRepairTrace: undefined, workerSourceOutcomes: undefined, fringeGrowth: undefined, layerProgram: null });
    expect(receipt).toMatchObject({ version: 'request-receipt-v1', phase: 'partial', imageCostMicros: 45_000,
      regionalRepairTrace: [], workerSourceOutcomes: [], fringeGrowthCount: 0, programAttempts: [] });
  });
});
