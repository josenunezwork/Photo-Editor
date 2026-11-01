import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageModelReceipt, GeneralImageModelRoutingPolicy, GeneralImageRoutingReason, GeneralImageModelRoute } from './types';

const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const model = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9._-]{1,100}$/.test(value);
const integer = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;

export function parseGeneralImageRouting(value: unknown): Readonly<{ route: GeneralImageModelRoute; reason: GeneralImageRoutingReason }> | null {
  const v = readExactDataRecord(value, { required: ['route', 'reason'] });
  if (!v || (v.route !== 'routine' && v.route !== 'repair') || typeof v.reason !== 'string' || !['routine', 'execution-failure', 'candidate-revision', 'no-progress'].includes(v.reason)) return null;
  if ((v.route === 'routine') !== (v.reason === 'routine')) return null;
  return { route: v.route, reason: v.reason as GeneralImageRoutingReason };
}

export function parseGeneralImageModelRoutingPolicy(value: unknown): GeneralImageModelRoutingPolicy | null {
  const v = readExactDataRecord(value, { required: ['policyId', 'routine', 'repair', 'maxRepairCallsPerTask', 'maxConcurrentModelCalls', 'maxInputTokens', 'maxOutputTokens'] });
  const routine = v ? readExactDataRecord(v.routine, { required: ['model', 'maxCostMicrosPerCall'] }) : null;
  const repair = v ? readExactDataRecord(v.repair, { required: ['model', 'maxCostMicrosPerCall'] }) : null;
  if (!v || !digest(v.policyId) || !routine || !repair || !model(routine.model) || !model(repair.model) || !integer(routine.maxCostMicrosPerCall, 100_000_000) || !routine.maxCostMicrosPerCall || !integer(repair.maxCostMicrosPerCall, 100_000_000) || !repair.maxCostMicrosPerCall || !integer(v.maxRepairCallsPerTask, 24) || !v.maxRepairCallsPerTask || !integer(v.maxConcurrentModelCalls, 8) || !v.maxConcurrentModelCalls || !integer(v.maxInputTokens, 64000) || !v.maxInputTokens || !integer(v.maxOutputTokens, 8192) || !v.maxOutputTokens) return null;
  return Object.freeze({ policyId: v.policyId, routine: Object.freeze({ model: routine.model, maxCostMicrosPerCall: routine.maxCostMicrosPerCall }), repair: Object.freeze({ model: repair.model, maxCostMicrosPerCall: repair.maxCostMicrosPerCall }), maxRepairCallsPerTask: v.maxRepairCallsPerTask, maxConcurrentModelCalls: v.maxConcurrentModelCalls, maxInputTokens: v.maxInputTokens, maxOutputTokens: v.maxOutputTokens });
}

export function parseGeneralImageModelReceipt(value: unknown): GeneralImageModelReceipt | null {
  const v = readExactDataRecord(value, { required: ['taskId', 'intentEpoch', 'policyId', 'route', 'model', 'reservedMicros', 'usage'] });
  if (!v || !id(v.taskId) || !integer(v.intentEpoch, Number.MAX_SAFE_INTEGER) || !digest(v.policyId) || (v.route !== 'routine' && v.route !== 'repair') || !model(v.model) || !integer(v.reservedMicros, 100_000_000) || !v.reservedMicros) return null;
  let usage: GeneralImageModelReceipt['usage'] = null;
  if (v.usage !== null) {
    const u = readExactDataRecord(v.usage, { required: ['inputTokens', 'outputTokens', 'cachedInputTokens', 'cacheWriteTokens', 'estimatedCostMicros'] });
    if (!u || !integer(u.inputTokens, 64000) || !integer(u.outputTokens, 8192) || !integer(u.cachedInputTokens, 64000) || !integer(u.cacheWriteTokens, 64000) || u.cachedInputTokens + u.cacheWriteTokens > u.inputTokens || !integer(u.estimatedCostMicros, v.reservedMicros)) return null;
    usage = { inputTokens: u.inputTokens, outputTokens: u.outputTokens, cachedInputTokens: u.cachedInputTokens, cacheWriteTokens: u.cacheWriteTokens, estimatedCostMicros: u.estimatedCostMicros };
  }
  return { taskId: v.taskId, intentEpoch: v.intentEpoch, policyId: v.policyId, route: v.route, model: v.model, reservedMicros: v.reservedMicros, usage };
}
