import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { GENERAL_IMAGE_MODEL_CALL_CAP_BOUNDS, GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA } from './types';
import type { GeneralImageModelCallCapacityCapability, GeneralImageModelCallCapacity, GeneralImageModelReceipt, GeneralImageModelRoutingPolicy, GeneralImageModelUsage, GeneralImageRoutingReason, GeneralImageModelRoute } from './types';

export const GENERAL_IMAGE_METERED_MAX_INPUT_TOKENS = 64_000;
export const GENERAL_IMAGE_METERED_MAX_OUTPUT_TOKENS = 8_192;

const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const model = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9._-]{1,100}$/.test(value);
const integer = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;

export function isSubscriptionPlannerProvider(provider: GeneralImageModelRoutingPolicy['plannerProvider']): boolean {
  return provider === 'agy-cli' || provider === 'codex-cli' || provider === 'claude-cli';
}

/** Metered API turns enforce policy token caps because token counts bound dollar spend; $0 subscription CLI turns record real counts without refusing long turns. */
export function isModelUsageWithinPolicy(
  usage: GeneralImageModelUsage,
  policy: Pick<GeneralImageModelRoutingPolicy, 'plannerProvider' | 'maxInputTokens' | 'maxOutputTokens'>,
): boolean {
  if (isSubscriptionPlannerProvider(policy.plannerProvider) && usage.estimatedCostMicros === 0) return true;
  return usage.inputTokens <= policy.maxInputTokens && usage.outputTokens <= policy.maxOutputTokens;
}

export function parseGeneralImageRouting(value: unknown): Readonly<{ route: GeneralImageModelRoute; reason: GeneralImageRoutingReason }> | null {
  const v = readExactDataRecord(value, { required: ['route', 'reason'] });
  if (!v || typeof v.route !== 'string' || typeof v.reason !== 'string') return null;
  const valid = (v.route === 'routine' && v.reason === 'routine')
    || (v.route === 'repair' && ['method-development', 'execution-failure', 'candidate-revision', 'no-progress'].includes(v.reason))
    || (v.route === 'critic' && v.reason === 'critic')
    || (v.route === 'expert-critic' && ['uncertain-review', 'method-qualification', 'collection-canary', 'generative-review'].includes(v.reason));
  if (!valid) return null;
  return { route: v.route as GeneralImageModelRoute, reason: v.reason as GeneralImageRoutingReason };
}

export function parseGeneralImageModelRoutingPolicy(value: unknown): GeneralImageModelRoutingPolicy | null {
  const v = readExactDataRecord(value, { required: ['policyId', 'plannerProvider', 'plannerAdapterRevision', 'routine', 'repair', 'critic', 'expert-critic', 'maxRepairCallsPerTask', 'maxConcurrentModelCalls', 'maxInputTokens', 'maxOutputTokens'] });
  const routine = v ? readExactDataRecord(v.routine, { required: ['model', 'maxCostMicrosPerCall'], optional: ['reasoningEffort'] }) : null;
  const repair = v ? readExactDataRecord(v.repair, { required: ['model', 'maxCostMicrosPerCall'], optional: ['reasoningEffort'] }) : null;
  const critic = v ? readExactDataRecord(v.critic, { required: ['model', 'maxCostMicrosPerCall'], optional: ['reasoningEffort'] }) : null;
  const expertCritic = v ? readExactDataRecord(v['expert-critic'], { required: ['model', 'maxCostMicrosPerCall'], optional: ['reasoningEffort'] }) : null;
  const routes = [routine, repair, critic, expertCritic];
  if (routes.some(route => route && Object.hasOwn(route, 'reasoningEffort') && (v?.plannerProvider !== 'openai' || !['none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(String(route.reasoningEffort)) || typeof route.reasoningEffort !== 'string'))) return null;
  const validProviderPair = Boolean(v && (
    (v.plannerProvider === 'openai' && v.plannerAdapterRevision === 'openai-responses-v1')
    || (v.plannerProvider === 'gemini' && v.plannerAdapterRevision === 'gemini-generate-content-v1')
    || (v.plannerProvider === 'claude-cli' && v.plannerAdapterRevision === 'claude-cli-stream-json-v1')
    || (v.plannerProvider === 'codex-cli' && v.plannerAdapterRevision === 'codex-cli-exec-json-v1')
    || (v.plannerProvider === 'agy-cli' && v.plannerAdapterRevision === 'agy-cli-acp-v1')
  ));
  const subscription = validProviderPair && isSubscriptionPlannerProvider(v!.plannerProvider as GeneralImageModelRoutingPolicy['plannerProvider']);
  const maxInputCap = subscription ? Number.MAX_SAFE_INTEGER : GENERAL_IMAGE_METERED_MAX_INPUT_TOKENS;
  const maxOutputCap = subscription ? Number.MAX_SAFE_INTEGER : GENERAL_IMAGE_METERED_MAX_OUTPUT_TOKENS;
  if (!v || !validProviderPair || !critic || !expertCritic || !model(critic.model) || !model(expertCritic.model) || !integer(critic.maxCostMicrosPerCall, 100_000_000) || !critic.maxCostMicrosPerCall || !integer(expertCritic.maxCostMicrosPerCall, 100_000_000) || !expertCritic.maxCostMicrosPerCall || !digest(v.policyId) || !routine || !repair || !model(routine.model) || !model(repair.model) || !integer(routine.maxCostMicrosPerCall, 100_000_000) || !routine.maxCostMicrosPerCall || !integer(repair.maxCostMicrosPerCall, 100_000_000) || !repair.maxCostMicrosPerCall || !integer(v.maxRepairCallsPerTask, 24) || !v.maxRepairCallsPerTask || !integer(v.maxConcurrentModelCalls, 8) || !v.maxConcurrentModelCalls || !integer(v.maxInputTokens, maxInputCap) || !v.maxInputTokens || !integer(v.maxOutputTokens, maxOutputCap) || !v.maxOutputTokens) return null;
  return Object.freeze({ policyId: v.policyId, plannerProvider: v.plannerProvider as GeneralImageModelRoutingPolicy['plannerProvider'], plannerAdapterRevision: v.plannerAdapterRevision as GeneralImageModelRoutingPolicy['plannerAdapterRevision'], routine: Object.freeze({ model: routine.model, maxCostMicrosPerCall: routine.maxCostMicrosPerCall, ...(typeof routine.reasoningEffort === 'string' ? { reasoningEffort: routine.reasoningEffort as import('./types').GeneralImageReasoningEffort } : {}) }), repair: Object.freeze({ model: repair.model, maxCostMicrosPerCall: repair.maxCostMicrosPerCall, ...(typeof repair.reasoningEffort === 'string' ? { reasoningEffort: repair.reasoningEffort as import('./types').GeneralImageReasoningEffort } : {}) }), critic: Object.freeze({ model: critic.model, maxCostMicrosPerCall: critic.maxCostMicrosPerCall, ...(typeof critic.reasoningEffort === 'string' ? { reasoningEffort: critic.reasoningEffort as import('./types').GeneralImageReasoningEffort } : {}) }), 'expert-critic': Object.freeze({ model: expertCritic.model, maxCostMicrosPerCall: expertCritic.maxCostMicrosPerCall, ...(typeof expertCritic.reasoningEffort === 'string' ? { reasoningEffort: expertCritic.reasoningEffort as import('./types').GeneralImageReasoningEffort } : {}) }), maxRepairCallsPerTask: v.maxRepairCallsPerTask, maxConcurrentModelCalls: v.maxConcurrentModelCalls, maxInputTokens: v.maxInputTokens, maxOutputTokens: v.maxOutputTokens });
}

export function parseGeneralImageModelReceipt(value: unknown): GeneralImageModelReceipt | null {
  const v = readExactDataRecord(value, { required: ['taskId', 'intentEpoch', 'policyId', 'route', 'model', 'reservedMicros', 'usage'] });
  if (!v || !id(v.taskId) || !integer(v.intentEpoch, Number.MAX_SAFE_INTEGER) || !digest(v.policyId) || (v.route !== 'routine' && v.route !== 'repair' && v.route !== 'critic' && v.route !== 'expert-critic') || !model(v.model) || !integer(v.reservedMicros, 100_000_000) || !v.reservedMicros) return null;
  let usage: GeneralImageModelReceipt['usage'] = null;
  if (v.usage !== null) {
    const u = readExactDataRecord(v.usage, { required: ['inputTokens', 'outputTokens', 'cachedInputTokens', 'cacheWriteTokens', 'estimatedCostMicros'] });
    if (!u || !integer(u.estimatedCostMicros, v.reservedMicros)) return null;
    // Metered turns bound tokens to the priced policy cap; $0 subscription turns admit real counts without truncating long turns.
    const inputCap = u.estimatedCostMicros === 0 ? Number.MAX_SAFE_INTEGER : GENERAL_IMAGE_METERED_MAX_INPUT_TOKENS;
    const outputCap = u.estimatedCostMicros === 0 ? Number.MAX_SAFE_INTEGER : GENERAL_IMAGE_METERED_MAX_OUTPUT_TOKENS;
    if (!integer(u.inputTokens, inputCap) || !integer(u.outputTokens, outputCap) || !integer(u.cachedInputTokens, inputCap) || !integer(u.cacheWriteTokens, inputCap) || u.cachedInputTokens + u.cacheWriteTokens > u.inputTokens) return null;
    usage = { inputTokens: u.inputTokens, outputTokens: u.outputTokens, cachedInputTokens: u.cachedInputTokens, cacheWriteTokens: u.cacheWriteTokens, estimatedCostMicros: u.estimatedCostMicros };
  }
  return { taskId: v.taskId, intentEpoch: v.intentEpoch, policyId: v.policyId, route: v.route, model: v.model, reservedMicros: v.reservedMicros, usage };
}

/** Advisory capacity includes the next call and uses its route ceiling, not estimated usage or an external runner cap. */
export function generalImagePlannerCallCapacity(input: Readonly<{
  modelCalls: number; maxModelCalls: number; repairCalls: number; maxRepairCalls: number | null; ceiling: number;
  assignmentReserved: number; assignmentAllowance: number; taskReserved: number; taskAllowance: number;
}>): number {
  const values = [input.modelCalls, input.maxModelCalls, input.repairCalls, input.ceiling, input.assignmentReserved, input.assignmentAllowance, input.taskReserved, input.taskAllowance];
  if (values.some(value => !Number.isSafeInteger(value) || value < 0) || input.ceiling === 0
    || (input.maxRepairCalls !== null && (!Number.isSafeInteger(input.maxRepairCalls) || input.maxRepairCalls < 0))) return 0;
  const remainingMicros = Math.max(0, Math.min(input.assignmentAllowance - input.assignmentReserved, input.taskAllowance - input.taskReserved));
  return Math.max(0, Math.min(input.maxModelCalls - input.modelCalls, input.maxRepairCalls === null ? input.maxModelCalls : input.maxRepairCalls - input.repairCalls, Math.floor(remainingMicros / input.ceiling)));
}

/** Review capacity deducts the current planner ceiling without spending or reserving any actual call. */
export function generalImageModelCallCapacity(input: Parameters<typeof generalImagePlannerCallCapacity>[0] & Readonly<{
  criticCeiling: number; expertCriticCeiling: number;
}>): GeneralImageModelCallCapacity | null {
  const values = [input.modelCalls, input.maxModelCalls, input.repairCalls, input.assignmentReserved, input.assignmentAllowance, input.taskReserved, input.taskAllowance];
  if (values.some(value => !Number.isSafeInteger(value) || value < 0)
    || !integer(input.maxModelCalls, GENERAL_IMAGE_MODEL_CALL_CAP_BOUNDS.max)
    || !integer(input.assignmentAllowance, 100_000_000) || !integer(input.taskAllowance, 100_000_000)
    || [input.ceiling, input.criticCeiling, input.expertCriticCeiling].some(value => !integer(value, 100_000_000) || value === 0)
    || input.maxRepairCalls !== null && !integer(input.maxRepairCalls, 24)) return null;
  const remainingGlobalCalls = Math.max(0, input.maxModelCalls - input.modelCalls);
  const remainingBudgetMicros = Math.max(0, Math.min(input.assignmentAllowance - input.assignmentReserved, input.taskAllowance - input.taskReserved));
  const remainingPlannerCalls = generalImagePlannerCallCapacity(input);
  const callsAfterPlanner = remainingPlannerCalls > 0 ? Math.max(0, remainingGlobalCalls - 1) : 0;
  const budgetAfterPlanner = Math.max(0, remainingBudgetMicros - input.ceiling);
  return {
    remainingGlobalCalls, remainingBudgetMicros, plannerRoute: input.maxRepairCalls === null ? 'routine' : 'repair', plannerCeilingMicros: input.ceiling, remainingPlannerCalls,
    criticCeilingMicros: input.criticCeiling, remainingCriticCallsAfterPlanner: Math.min(callsAfterPlanner, Math.floor(budgetAfterPlanner / input.criticCeiling)),
    expertCriticCeilingMicros: input.expertCriticCeiling, remainingExpertCriticCallsAfterPlanner: Math.min(callsAfterPlanner, Math.floor(budgetAfterPlanner / input.expertCriticCeiling)),
  };
}

export function parseGeneralImageModelCallCapacity(value: unknown): GeneralImageModelCallCapacity | null {
  const v = readExactDataRecord(value, { required: ['remainingGlobalCalls', 'remainingBudgetMicros', 'plannerRoute', 'plannerCeilingMicros', 'remainingPlannerCalls', 'criticCeilingMicros', 'remainingCriticCallsAfterPlanner', 'expertCriticCeilingMicros', 'remainingExpertCriticCallsAfterPlanner'] });
  if (!v || (v.plannerRoute !== 'routine' && v.plannerRoute !== 'repair') || !integer(v.remainingGlobalCalls, GENERAL_IMAGE_MODEL_CALL_CAP_BOUNDS.max)
    || !integer(v.remainingBudgetMicros, 100_000_000) || !integer(v.remainingPlannerCalls, GENERAL_IMAGE_MODEL_CALL_CAP_BOUNDS.max)
    || !integer(v.plannerCeilingMicros, 100_000_000) || v.plannerCeilingMicros === 0
    || !integer(v.criticCeilingMicros, 100_000_000) || v.criticCeilingMicros === 0
    || !integer(v.expertCriticCeilingMicros, 100_000_000) || v.expertCriticCeilingMicros === 0
    || !integer(v.remainingCriticCallsAfterPlanner, GENERAL_IMAGE_MODEL_CALL_CAP_BOUNDS.max) || !integer(v.remainingExpertCriticCallsAfterPlanner, GENERAL_IMAGE_MODEL_CALL_CAP_BOUNDS.max)) return null;
  const plannerBudgetCapacity = Math.min(v.remainingGlobalCalls, Math.floor(v.remainingBudgetMicros / v.plannerCeilingMicros));
  if (v.remainingPlannerCalls > plannerBudgetCapacity || v.plannerRoute === 'routine' && v.remainingPlannerCalls !== plannerBudgetCapacity) return null;
  const callsAfterPlanner = v.remainingPlannerCalls > 0 ? Math.max(0, v.remainingGlobalCalls - 1) : 0;
  const budgetAfterPlanner = Math.max(0, v.remainingBudgetMicros - v.plannerCeilingMicros);
  if (v.remainingCriticCallsAfterPlanner !== Math.min(callsAfterPlanner, Math.floor(budgetAfterPlanner / v.criticCeilingMicros))
    || v.remainingExpertCriticCallsAfterPlanner !== Math.min(callsAfterPlanner, Math.floor(budgetAfterPlanner / v.expertCriticCeilingMicros))) return null;
  return {
    remainingGlobalCalls: v.remainingGlobalCalls, remainingBudgetMicros: v.remainingBudgetMicros, plannerRoute: v.plannerRoute, plannerCeilingMicros: v.plannerCeilingMicros, remainingPlannerCalls: v.remainingPlannerCalls,
    criticCeilingMicros: v.criticCeilingMicros, remainingCriticCallsAfterPlanner: v.remainingCriticCallsAfterPlanner,
    expertCriticCeilingMicros: v.expertCriticCeilingMicros, remainingExpertCriticCallsAfterPlanner: v.remainingExpertCriticCallsAfterPlanner,
  };
}

export function parseGeneralImageModelCallCapacityCapability(value: unknown): GeneralImageModelCallCapacityCapability | null {
  const v = readExactDataRecord(value, { required: ['version', 'ready'] });
  return v?.version === GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA && typeof v.ready === 'boolean'
    ? { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: v.ready } : null;
}
