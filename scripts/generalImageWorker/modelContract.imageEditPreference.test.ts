import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract } from './modelContract';
import { modelText } from './modelContractTestView';

const imageService = { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 4_520_000, executionRevision: 'gemini-image-jpeg-full-frame-v3-best-of-3-ranked-v1' };
const request: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task-1', intentEpoch: 0, role: 'planner', routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 5_000_000, planAllowed: true, goal: 'Relight the sofa for evening sun.',
  assets: [{ id: 'source', name: 'source', role: 'source', width: 1, height: 1 }], journal: [], previews: [], feedback: '', shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8,
  imageServicesAllowed: true, imageService, maxImageCostMicros: 27_120_000, requirements: [{ id: 'req-1', text: 'Relight the sofa.', status: 'open' }], step: 1,
};
const instructions = (patch: Partial<GeneralImageModelRequest>) => modelText(prepareGeneralImageModelContract({ ...request, ...patch } as GeneralImageModelRequest));

describe('planner image-edit preference guidance', () => {
  it('steers planners toward admitted image edits for photographic changes and names the best-of contract', () => {
    const text = instructions({});
    expect(text).toContain('contact or cast shadow, relighting and light direction, reflections');
    expect(text).toContain('make the next experiment an image-edit bounded to that box with the task mask or a targetRegionId');
    expect(text).toContain('one image-edit costs one review, not one per rendering');
    expect(text).not.toContain('Use image editing only when enabled and necessary.');
  });
  it('omits the best-of note for a single-rendering service and all preference text when edits are unavailable', () => {
    expect(instructions({ imageService: { ...imageService, executionRevision: 'gemini-image-jpeg-full-frame-v3', maxCostMicrosPerCall: 1_500_000 } })).not.toContain('one image-edit costs one review');
    for (const patch of [{ imageServicesAllowed: false }, { maxImageCostMicros: 1_000_000 }, { role: 'critic' as const }]) {
      expect(instructions(patch)).not.toContain('An admitted image-edit is a strong, inexpensive tool');
      expect(instructions(patch)).not.toContain('-> bounded image-edit');
    }
  });

  it('routes defect classes through one table whose image-edit rows follow admission, with the role statement first', () => {
    const admitted = instructions({});
    expect(admitted.startsWith('You are a planner for a bounded image-editing task. Return the required JSON envelope only.')).toBe(true);
    // Defect routing is per-turn guidance after the role-static instructions, so the cached instructions never vary with it.
    expect(admitted.indexOf(' Defect routing: ')).toBeGreaterThan(admitted.indexOf('Before choosing source support'));
    expect(prepareGeneralImageModelContract({ ...request } as GeneralImageModelRequest).instructions).not.toContain('Defect routing:');
    expect(admitted).toContain('uniform tonal or white-balance shift -> native adjustment or a Python color fit');
    expect(admitted).toContain('material or real-surface recolor, contact or cast shadow');
    expect(admitted).toContain('then an image-edit bounded by the task mask or a targetRegionId on its worst1/worst2 boxes');
    expect(admitted).toContain('derive dilate with radiusPx 1-2 on it: SAM masks stop short of anti-aliased rims');
    expect(admitted).not.toContain('Prefer an applicable existing masked hue-saturation');
    expect(admitted).not.toContain('Use image editing when enabled and suited to the change.');
    const local = instructions({ imageServicesAllowed: false });
    expect(local).toContain(' Defect routing: thin edge halo or stair-step -> one bounded Python edge cleanup per region; uniform tonal');
    expect(local).not.toContain('worst1/worst2');
    expect(local).not.toContain('SAM masks stop short');
    expect(local).toContain('Prefer an applicable existing masked hue-saturation or brightness-contrast adjustment, then bounded local Python where needed, and synthesis where necessary');
  });
});
