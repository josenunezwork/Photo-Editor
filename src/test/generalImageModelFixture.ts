import type { GeneralImageModelRequest, GeneralImageModelRoutingPolicy, GeneralImageModelTurnResult, GeneralImageProposal } from '@/lib/automation/generalImage/types';
import type { GeneralImageCriteriaRevisionProposal } from '@/lib/automation/generalImage/criteriaRevisionTypes';

export const GENERAL_IMAGE_TEST_POLICY: GeneralImageModelRoutingPolicy = Object.freeze({
  policyId: 'a'.repeat(64),
  plannerProvider: 'openai',
  plannerAdapterRevision: 'openai-responses-v1',
  routine: Object.freeze({ model: 'test-routine', maxCostMicrosPerCall: 21_000 }),
  repair: Object.freeze({ model: 'test-repair', maxCostMicrosPerCall: 210_000 }),
  critic: Object.freeze({ model: 'test-critic', maxCostMicrosPerCall: 21_000 }),
  'expert-critic': Object.freeze({ model: 'test-expert-critic', maxCostMicrosPerCall: 210_000 }),
  maxRepairCallsPerTask: 24,
  maxConcurrentModelCalls: 4,
  maxInputTokens: 64_000,
  maxOutputTokens: 8_192,
});

export function generalImageTestTurn(request: GeneralImageModelRequest, proposal: GeneralImageProposal): GeneralImageModelTurnResult {
  return { proposal, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: request.routingPolicyId,
    route: request.routing.route, model: GENERAL_IMAGE_TEST_POLICY[request.routing.route].model, reservedMicros: 1000, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } } };
}

export function generalImageTestReconciliation(request: GeneralImageModelRequest, updates: GeneralImageCriteriaRevisionProposal['updates'] = []): GeneralImageCriteriaRevisionProposal {
  const context = request.criteriaRevision;
  if (!context) throw new Error('Expected a criteria reconciliation request.');
  return { kind: 'reconcile-requirements', intentEpoch: context.intentEpoch, baseCriteriaDigest: context.baseCriteriaDigest, directionDigest: context.directionDigest, updates, summary: 'Reconciled the current direction.' };
}

export function generalImageTestImplementation(implementation: (request: GeneralImageModelRequest, signal: AbortSignal) => Promise<GeneralImageProposal>): (request: GeneralImageModelRequest, signal: AbortSignal) => Promise<GeneralImageModelTurnResult> {
  return async (request, signal) => generalImageTestTurn(request, await implementation(request, signal));
}
