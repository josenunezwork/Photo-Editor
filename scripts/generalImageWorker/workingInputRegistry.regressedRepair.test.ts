import { describe, expect, it } from 'vitest';
import { createGeneralImagePreview, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';
import { createRoutingPolicy } from './providerRouting';
import { WorkingInputRegistry } from './workingInputRegistry';

const policy = createRoutingPolicy('gpt-6.1-terra', 'gpt-6.1-sol');
const service = { provider: 'openai', model: 'test-image', executionRevision: 'openai-image-png-v2', maxCostMicrosPerCall: 1000 };
const signal = new AbortController().signal;
const px = (values: number[]): GeneralImagePixels => encodeGeneralImagePixels(3, 1, new Uint8Array(values))!;
const ids = ['req-1', 'req-2', 'req-3', 'req-4', 'req-5'];

async function regressedSettlement(preservation: 'regressed' | 'preserved') {
  const source: GeneralImageAsset = { ...px([10, 20, 30, 255, 40, 50, 60, 255, 80, 90, 100, 1]), id: 'source', name: 'Source', role: 'source' };
  const mask: GeneralImageAsset = { ...px([255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0]), id: 'mask', name: 'Mask', role: 'mask' };
  const footprint = px([255, 255, 255, 255, 255, 255, 255, 0, 255, 255, 255, 0]);
  const candidate = px([110, 20, 30, 255, 40, 50, 60, 255, 80, 90, 100, 1]);
  const registry = new WorkingInputRegistry({ taskId: 'task', source, mask, imageService: service, policy, expiresAt: Date.now() + 600000, isCurrent: epoch => epoch === 0 });
  const planner: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 1000000, planAllowed: false, goal: 'Composite the woman with clean edges', assets: [source, mask].map(({ rgbaBase64: _pixels, ...info }) => info), journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], remainingExperiments: 8, imageServicesAllowed: true, imageService: service, maxImageCostMicros: 10000, requirements: ids.map(id => ({ id, text: `Requirement ${id}`, status: 'open' as const })), step: 1 };
  await registry.useContext(planner);
  const output = (await registry.registerOutput({ kind: 'python', pixels: candidate, input: source, effectiveMask: footprint }, signal))!;
  const critic: GeneralImageModelRequest = { ...planner, role: 'critic', routing: { route: 'critic', reason: 'critic' }, requirements: ids.map(id => ({ id, text: `Requirement ${id}` })), previews: [await createGeneralImagePreview(source, 'source', 'source'), await createGeneralImagePreview(candidate, 'candidate', 'candidate')], workingReview: { outputId: output.outputId, scopeDigest: output.scopeDigest, candidate } };
  expect(prepareGeneralImageModelContract(critic).instructions.length).toBeGreaterThan(0);
  const pending = (await registry.prepareReview(critic, signal))!;
  expect(pending).not.toBeNull();
  // The s03 shape: four requirements met, one unmet, and a preservation regression elsewhere in the frame.
  const raw = { proposal: {
    kind: 'critique', verdict: 'revise', uncertainReason: null, summary: 'The rim is gone but a white remnant was introduced at the hip.', issues: ['A white matte remnant was introduced at the hip.'], metRequirementIds: ids.slice(0, 4), unmetRequirementIds: ['req-5'],
    sourceComparison: {
      revision: 'source-comparison-v2', reviewScope: 'individual-item', edgeEvidence: 'sufficient',
      requirements: ids.map((requirementId, index) => ({ requirementId, sourceObservation: 'The source shows this element.', candidateObservation: index < 4 ? 'The candidate satisfies this element.' : 'The candidate still shows a white remnant here.', result: index < 4 ? 'met' : 'unmet' })),
      preservation: { sourceLandmarks: ['Subject hip contour'], candidateDifferences: ['A white remnant appears at the hip.'], result: preservation },
    },
  } };
  const proposal = validateGeneralImageModelProposal(raw, critic);
  const settled = registry.settleReviewOutcome(pending.token, { proposal, receipt: { taskId: 'task', intentEpoch: 0, policyId: policy.policyId, route: 'critic', model: policy.critic.model, reservedMicros: policy.critic.maxCostMicrosPerCall, usage: { inputTokens: 100, outputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 30 } } }, signal);
  return { proposal, settled, output };
}

describe('a regressed REVISE remains a working repair input', () => {
  it('keeps the critic met IDs through the regression projection so the registry admits the repair review', async () => {
    const { proposal, settled, output } = await regressedSettlement('regressed');
    expect(settled.workingAcceptedReview).toBeNull();
    expect(settled.workingRepairReview).not.toBeNull();
    // The critic's own revise summary names the defect and is kept; only the verdict and IDs are projected.
    expect(proposal).toMatchObject({ kind: 'critique', verdict: 'revise', summary: 'The rim is gone but a white remnant was introduced at the hip.', metRequirementIds: ids.slice(0, 4), unmetRequirementIds: ['req-5'] });
    expect(settled.workingRepairReview).toMatchObject({ verdict: 'revise', outputId: output.outputId });
  });

  it('matches the non-regressed revise, which was already admitted', async () => {
    const { proposal, settled } = await regressedSettlement('preserved');
    expect(proposal).toMatchObject({ verdict: 'revise', metRequirementIds: ids.slice(0, 4), unmetRequirementIds: ['req-5'] });
    expect(settled.workingRepairReview).not.toBeNull();
  });
});
