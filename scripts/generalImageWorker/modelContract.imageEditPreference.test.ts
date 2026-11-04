import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract } from './modelContract';

const imageService = { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 4_520_000, executionRevision: 'gemini-image-jpeg-full-frame-v3-best-of-3-ranked-v1' };
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'Relight the sofa for evening sun.',
  assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8,
  imageServicesAllowed: true, imageService, maxImageCostMicros: 27_120_000, requirements: [{ id: 'req-1', text: 'Relight the sofa.', status: 'open' }], step: 1,
};
const instructions = (patch: Partial<GeneralImageModelRequest>) => prepareGeneralImageModelContract({ ...request, ...patch } as GeneralImageModelRequest).instructions;

describe('planner image-edit preference guidance', () => {
  it('steers planners toward admitted image edits for photographic changes and names the best-of contract', () => {
    const text = instructions({});
    expect(text).toContain('Prefer image-edit for photographic changes');
    expect(text).toContain('relighting and light direction, cast and contact shadows');
    expect(text).toContain('defringeSubjectEdges for a first pass on thin matte-edge halos');
    expect(text).toContain('make the next experiment an image-edit bounded to that box');
    expect(text).toContain('one image-edit costs one review, not one per rendering');
    expect(text).not.toContain('Use image editing only when enabled and necessary.');
  });
  it('omits the best-of note for a single-rendering service and all preference text when edits are unavailable', () => {
    expect(instructions({ imageService: { ...imageService, executionRevision: 'gemini-image-jpeg-full-frame-v3', maxCostMicrosPerCall: 1_500_000 } })).not.toContain('one image-edit costs one review');
    expect(instructions({ imageServicesAllowed: false })).not.toContain('Prefer image-edit for photographic changes');
    expect(instructions({ maxImageCostMicros: 1_000_000 })).not.toContain('Prefer image-edit for photographic changes');
    expect(instructions({ role: 'critic' })).not.toContain('Prefer image-edit for photographic changes');
  });
});
