import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/localRepairInputTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract } from './modelContract';
import { modelMetadata, modelMetadataText, modelText } from './modelContractTestView';

const source = { id: 'source', name: 'Source', role: 'source' as const, width: 800, height: 400 };
const preview = { assetId: 'source', role: 'source' as const, width: 512, height: 256, dataUrl: 'data:image/png;base64,c291cmNl' };
const repairPreview = { ...preview, assetId: 'REPAIR', role: 'candidate' as const, dataUrl: 'data:image/png;base64,cmVwYWly' };
const hint = { version: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, sourceAssetId: 'REPAIR' as const, parentAssetId: 'source' as const, verdict: 'revise' as const, summary: 'A pale strip remains.', issues: ['Pale strip beside the lamp.'] };
const base: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-end', intentEpoch: 0, role: 'planner', routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 100,
  planAllowed: false, goal: 'Recolor the truck deep blue.', assets: [source], journal: [], previews: [preview], feedback: '', previousProgram: null,
  shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], remainingExperiments: 4, imageServicesAllowed: false, maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Recolor the truck.', status: 'open' }], step: 9,
};
const repairable: GeneralImageModelRequest = { ...base, localRepairInput: hint, previews: [preview, repairPreview] };
const timed = (request: GeneralImageModelRequest, remainingTaskMs: number, cycleEstimateMs: number) => ({ ...request, remainingTaskMs, cycleEstimateMs }) as GeneralImageModelRequest;
const END_GAME = 'Little task time remains: make exactly one bounded repair of the reviewed candidate\'s open findings';

describe('end-game planner guidance', () => {
  it('appears only with fewer than two cycles left and a reviewed repair input', () => {
    const late = prepareGeneralImageModelContract(timed(repairable, 300_000, 200_000));
    expect(modelText(late).endsWith(' do not start new localization or a new plan.')).toBe(true);
    expect(modelText(late)).toContain(END_GAME);
    expect(modelText(prepareGeneralImageModelContract(timed(repairable, 400_000, 200_000)))).not.toContain(END_GAME);
    expect(modelText(prepareGeneralImageModelContract(timed(base, 300_000, 200_000)))).not.toContain(END_GAME);
    expect(modelText(prepareGeneralImageModelContract(repairable))).not.toContain(END_GAME);
    expect(modelText(prepareGeneralImageModelContract({ ...timed(repairable, 300_000, 200_000), remainingTaskMs: Number.NaN } as GeneralImageModelRequest))).not.toContain(END_GAME);
  });

  it('renders task time last in planner metadata so the cached prefix is unchanged', () => {
    const early = prepareGeneralImageModelContract(timed(repairable, 900_000, 200_000)), plain = prepareGeneralImageModelContract(repairable);
    const keys = Object.keys(modelMetadata(early) as Record<string, unknown>);
    expect(keys.slice(-2)).toEqual(['remainingTaskMs', 'cycleEstimateMs']);
    expect(modelMetadataText(early).startsWith(modelMetadataText(plain).slice(0, -1))).toBe(true);
    expect(modelText(early)).toBe(modelText(plain));
  });
});
