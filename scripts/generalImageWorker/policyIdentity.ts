import { createHash } from 'node:crypto';
import { isSubscriptionPlannerProvider, parseGeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/modelRouting';
import type { GeneralImageModelRequest, GeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/types';

/** Binds a reviewed planner recipient and adapter to the complete priced routing policy. */
export function createPlannerRoutingPolicy(body: Omit<GeneralImageModelRoutingPolicy, 'policyId'>): GeneralImageModelRoutingPolicy {
  const normalized = parseGeneralImageModelRoutingPolicy({ policyId: '0'.repeat(64), ...body });
  if (!normalized) throw new Error('Invalid planner routing policy.');
  const { policyId: _placeholder, ...identity } = normalized;
  const policyId = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  return Object.freeze({ ...normalized, policyId });
}

/** Composes planner (routine/repair) and critic (critic/expert-critic) provider policies into one 4-route policy naming each route's provider. */
export function createHybridRoutingPolicy(
  plannerPolicy: GeneralImageModelRoutingPolicy,
  criticPolicy: GeneralImageModelRoutingPolicy,
): GeneralImageModelRoutingPolicy {
  const plannerSub = isSubscriptionPlannerProvider(plannerPolicy.plannerProvider);
  const criticSub = isSubscriptionPlannerProvider(criticPolicy.plannerProvider);
  const maxInputTokens = plannerSub && criticSub
    ? Math.max(plannerPolicy.maxInputTokens, criticPolicy.maxInputTokens)
    : !plannerSub && !criticSub
      ? Math.min(plannerPolicy.maxInputTokens, criticPolicy.maxInputTokens)
      : plannerSub
        ? criticPolicy.maxInputTokens
        : plannerPolicy.maxInputTokens;
  const maxOutputTokens = plannerSub && criticSub
    ? Math.max(plannerPolicy.maxOutputTokens, criticPolicy.maxOutputTokens)
    : !plannerSub && !criticSub
      ? Math.min(plannerPolicy.maxOutputTokens, criticPolicy.maxOutputTokens)
      : plannerSub
        ? criticPolicy.maxOutputTokens
        : plannerPolicy.maxOutputTokens;
  return createPlannerRoutingPolicy({
    plannerProvider: plannerPolicy.plannerProvider,
    plannerAdapterRevision: plannerPolicy.plannerAdapterRevision,
    routine: { ...plannerPolicy.routine, provider: plannerPolicy.plannerProvider, adapterRevision: plannerPolicy.plannerAdapterRevision },
    repair: { ...plannerPolicy.repair, provider: plannerPolicy.plannerProvider, adapterRevision: plannerPolicy.plannerAdapterRevision },
    critic: { ...criticPolicy.critic, provider: criticPolicy.plannerProvider, adapterRevision: criticPolicy.plannerAdapterRevision },
    'expert-critic': { ...criticPolicy['expert-critic'], provider: criticPolicy.plannerProvider, adapterRevision: criticPolicy.plannerAdapterRevision },
    maxRepairCallsPerTask: plannerPolicy.maxRepairCallsPerTask,
    maxConcurrentModelCalls: Math.min(plannerPolicy.maxConcurrentModelCalls, criticPolicy.maxConcurrentModelCalls),
    maxInputTokens,
    maxOutputTokens,
  });
}

/**
 * Authorizes a sub-provider to accept a request bound to a composed hybrid routing policy without cloning the request
 * object, so all WeakMap-bound verified review, mask coverage, and Python tool contexts stay attached to the exact reference.
 */
const hybridPolicyBindings = new WeakMap<GeneralImageModelRequest, Readonly<{ hybridPolicyId: string; subPolicyId: string }>>();

export function bindHybridRoutingPolicy(
  request: GeneralImageModelRequest,
  hybridPolicyId: string,
  subPolicyId: string,
): void {
  hybridPolicyBindings.set(request, Object.freeze({ hybridPolicyId, subPolicyId }));
}

export function matchesProviderRoutingPolicy(
  request: GeneralImageModelRequest,
  subPolicyId: string,
): boolean {
  if (request.routingPolicyId === subPolicyId) return true;
  const binding = hybridPolicyBindings.get(request);
  return binding !== undefined && binding.hybridPolicyId === request.routingPolicyId && binding.subPolicyId === subPolicyId;
}
