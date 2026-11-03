import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageModelReceipt, GeneralImageModelRoutingPolicy, GeneralImageRoutingReason, GeneralImageModelRoute } from './types';

const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const model = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9._-]{1,100}$/.test(value);
const integer = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;

export function parseGeneralImageRouting(value: unknown): Readonly<{ route: GeneralImageModelRoute; reason: GeneralImageRoutingReason }> | null {
  const v = readExactDataRecord(value, { required: ['route', 'reason'] });
  if (!v || typeof v.route !== 'string' || typeof v.reason !== 'string') return null;
  const valid = (v.route === 'routine' && v.reason === 'routine')
    || (v.route === 'repair' && ['method-development', 'execution-failure', 'candidate-revision', 'no-progress'].includes(v.reason))
    || (v.route === 'critic' && v.reason === 'critic')
    || (v.route === 'expert-critic' && ['uncertain-review', 'method-qualification', 'cohort-canary', 'collection-canary', 'generative-review'].includes(v.reason));
  if (!valid) return null;
  return { route: v.route as GeneralImageModelRoute, reason: v.reason as GeneralImageRoutingReason };
}

export function parseGeneralImageModelRoutingPolicy(value: unknown): GeneralImageModelRoutingPolicy | null {
  const v = readExactDataRecord(value, { required: ['policyId', 'plannerProvider', 'plannerAdapterRevision', 'routine', 'repair', 'critic', 'expert-critic', 'maxRepairCallsPerTask', 'maxConcurrentModelCalls', 'maxInputTokens', 'maxOutputTokens'] });
  const routine = v ? readExactDataRecord(v.routine, { required: ['model', 'maxCostMicrosPerCall'] }) : null;
  const repair = v ? readExactDataRecord(v.repair, { required: ['model', 'maxCostMicrosPerCall'] }) : null;
  const critic = v ? readExactDataRecord(v.critic, { required: ['model', 'maxCostMicrosPerCall'] }) : null;
  const expertCritic = v ? readExactDataRecord(v['expert-critic'], { required: ['model', 'maxCostMicrosPerCall'] }) : null;
  if (!v || !((v.plannerProvider === 'openai' && v.plannerAdapterRevision === 'openai-responses-v1') || (v.plannerProvider === 'gemini' && v.plannerAdapterRevision === 'gemini-generate-content-v1')) || !critic || !expertCritic || !model(critic.model) || !model(expertCritic.model) || !integer(critic.maxCostMicrosPerCall, 100_000_000) || !critic.maxCostMicrosPerCall || !integer(expertCritic.maxCostMicrosPerCall, 100_000_000) || !expertCritic.maxCostMicrosPerCall || !digest(v.policyId) || !routine || !repair || !model(routine.model) || !model(repair.model) || !integer(routine.maxCostMicrosPerCall, 100_000_000) || !routine.maxCostMicrosPerCall || !integer(repair.maxCostMicrosPerCall, 100_000_000) || !repair.maxCostMicrosPerCall || !integer(v.maxRepairCallsPerTask, 24) || !v.maxRepairCallsPerTask || !integer(v.maxConcurrentModelCalls, 8) || !v.maxConcurrentModelCalls || !integer(v.maxInputTokens, 64000) || !v.maxInputTokens || !integer(v.maxOutputTokens, 8192) || !v.maxOutputTokens) return null;
  return Object.freeze({ policyId: v.policyId, plannerProvider: v.plannerProvider, plannerAdapterRevision: v.plannerAdapterRevision, routine: Object.freeze({ model: routine.model, maxCostMicrosPerCall: routine.maxCostMicrosPerCall }), repair: Object.freeze({ model: repair.model, maxCostMicrosPerCall: repair.maxCostMicrosPerCall }), critic: Object.freeze({ model: critic.model, maxCostMicrosPerCall: critic.maxCostMicrosPerCall }), 'expert-critic': Object.freeze({ model: expertCritic.model, maxCostMicrosPerCall: expertCritic.maxCostMicrosPerCall }), maxRepairCallsPerTask: v.maxRepairCallsPerTask, maxConcurrentModelCalls: v.maxConcurrentModelCalls, maxInputTokens: v.maxInputTokens, maxOutputTokens: v.maxOutputTokens });
}

export function parseGeneralImageModelReceipt(value: unknown): GeneralImageModelReceipt | null {
  const v = readExactDataRecord(value, { required: ['taskId', 'intentEpoch', 'policyId', 'route', 'model', 'reservedMicros', 'usage'] });
  if (!v || !id(v.taskId) || !integer(v.intentEpoch, Number.MAX_SAFE_INTEGER) || !digest(v.policyId) || (v.route !== 'routine' && v.route !== 'repair' && v.route !== 'critic' && v.route !== 'expert-critic') || !model(v.model) || !integer(v.reservedMicros, 100_000_000) || !v.reservedMicros) return null;
  let usage: GeneralImageModelReceipt['usage'] = null;
  if (v.usage !== null) {
    const u = readExactDataRecord(v.usage, { required: ['inputTokens', 'outputTokens', 'cachedInputTokens', 'cacheWriteTokens', 'estimatedCostMicros'] });
    if (!u || !integer(u.inputTokens, 64000) || !integer(u.outputTokens, 8192) || !integer(u.cachedInputTokens, 64000) || !integer(u.cacheWriteTokens, 64000) || u.cachedInputTokens + u.cacheWriteTokens > u.inputTokens || !integer(u.estimatedCostMicros, v.reservedMicros)) return null;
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
