import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_LIMITS, GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA } from '@/lib/automation/generalImage/diagnosticCandidateTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract } from './modelContract';
import { modelText } from './modelContractTestView';

const planner: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'observed-task', intentEpoch: 0, role: 'planner', routingPolicyId: 'policy', routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 100,
  planAllowed: false, goal: 'Recolor the panel.', assets: [{ id: 'source', name: 'Source', role: 'source', width: 100, height: 100 }], journal: [], previews: [], feedback: '', previousProgram: null,
  shareEvidence: true, remainingInspections: 2, observations: [], userDirections: [], remainingExperiments: 4, imageServicesAllowed: false, maxImageCostMicros: 0,
  requirements: [{ id: 'req-1', text: 'Recolor the panel.' }], step: 3,
};
const NOTE = 'the images["OBSERVED"] key exists only inside diagnostic-candidate programs, never in ordinary experiments';

describe('diagnostic OBSERVED key guidance', () => {
  it('scopes OBSERVED to diagnostic-candidate programs wherever the diagnostic contract is offered', () => {
    const diagnosticCandidate = { version: GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_SCHEMA, ready: true, maxCropEdge: GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_LIMITS.maxCropEdge, maxRetained: GENERAL_IMAGE_DIAGNOSTIC_CANDIDATE_LIMITS.maxRetained };
    const offered = modelText(prepareGeneralImageModelContract({ ...planner, diagnosticCandidate } as GeneralImageModelRequest));
    expect(offered).toContain('images["OBSERVED"]');
    expect(offered).toContain(`The previous-candidate preview is read-only review context, and a Python input only under its own asset ID when the host supplies it as a reference; ${NOTE}.`);
    expect(modelText(prepareGeneralImageModelContract(planner))).not.toContain(NOTE);
  });
});
