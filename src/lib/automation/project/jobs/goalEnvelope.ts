import { freezeDto, readDenseDataArray, readExactDataRecord } from '@/lib/automation/agent/trust/agentAuthorityProfile';

export const ADAPTIVE_GOAL_ENVELOPE_V1 = 'adaptive-goal-envelope-v1' as const;
const DIGEST = /^[a-f0-9]{64}$/;
const OPS = ['set-layer-opacity', 'set-layer-visibility', 'set-effect-enabled'] as const;
const METRICS = ['changed-pixel-coverage', 'mean-absolute-rgba-delta', 'max-absolute-rgba-delta', 'contrast', 'histogram-spread', 'opacity-basis-points', 'visibility-basis-points'] as const;
type Operation = typeof OPS[number];
type Metric = typeof METRICS[number];
type Unit = 'basis-points' | 'boolean' | 'index';
type ParameterBound = Readonly<{ key: string; min: number; max: number; unit: Unit }>;
export interface AdaptiveGoalEnvelopeV1 { readonly version: typeof ADAPTIVE_GOAL_ENVELOPE_V1; readonly profileId: 'project-l'; readonly goalDigest: string; readonly operations: ReadonlyArray<Readonly<{ operation: Operation; parameterBounds: ReadonlyArray<ParameterBound> }>>; readonly requiredPostconditions: ReadonlyArray<Readonly<{ metric: Metric; comparator: 'gte' | 'lte' | 'eq'; value: number; tolerance: number }>>; readonly measurement: Readonly<{ scope: 'document' | 'active-layer'; metrics: readonly Metric[]; maxSamples: number }>; readonly maxTargets: number; readonly maxMutationsPerTarget: number; }
const safe = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1_000_000;
const integer = (v: unknown): v is number => Number.isSafeInteger(v);
const digest = (v: unknown): v is string => typeof v === 'string' && DIGEST.test(v);
const defineOwnProperty = Object.defineProperty;

/** Appends parser-owned DTO data without consulting numeric setters on Array.prototype. */
function appendDenseData<T>(target: T[], value: T): void {
  defineOwnProperty(target, String(target.length), { value, enumerable: true, configurable: true, writable: true });
}

function isExpectedParameter(operation: Operation, bound: ParameterBound): boolean {
  if (operation === 'set-layer-opacity') return bound.key === 'opacityBps' && bound.unit === 'basis-points' && bound.min >= 0 && bound.max <= 10000;
  if (operation === 'set-layer-visibility') return bound.key === 'visibleBps' && bound.unit === 'boolean' && bound.min >= 0 && bound.max <= 10000 && bound.min <= 10000 && bound.max >= 0 && [bound.min, bound.max].every(value => value === 0 || value === 10000);
  return (bound.key === 'enabledBps' && bound.unit === 'boolean' && bound.min >= 0 && bound.max <= 10000 && [bound.min, bound.max].every(value => value === 0 || value === 10000)) || (bound.key === 'effectIndex' && bound.unit === 'index' && integer(bound.min) && integer(bound.max) && bound.min === bound.max && bound.min >= 0 && bound.max <= 255);
}
function expectedParameterKeys(operation: Operation): readonly string[] {
  return operation === 'set-layer-opacity' ? ['opacityBps'] : operation === 'set-layer-visibility' ? ['visibleBps'] : ['enabledBps', 'effectIndex'];
}
function isDirectOperationMetric(metric: Metric, operations: readonly Operation[]): boolean {
  return (metric === 'opacity-basis-points' && operations.includes('set-layer-opacity')) || (metric === 'visibility-basis-points' && operations.includes('set-layer-visibility'));
}

export function parseAdaptiveGoalEnvelopeV1(value: unknown): AdaptiveGoalEnvelopeV1 | null {
  const raw = readExactDataRecord(value, ['version', 'profileId', 'goalDigest', 'operations', 'requiredPostconditions', 'measurement', 'maxTargets', 'maxMutationsPerTarget']);
  const rawOperations = readDenseDataArray(raw?.operations, 3); const rawPostconditions = readDenseDataArray(raw?.requiredPostconditions, 7);
  if (!raw || raw.version !== ADAPTIVE_GOAL_ENVELOPE_V1 || raw.profileId !== 'project-l' || !digest(raw.goalDigest) || !rawOperations || rawOperations.length === 0 || !rawPostconditions || rawPostconditions.length === 0 || !integer(raw.maxTargets) || raw.maxTargets < 1 || raw.maxTargets > 1000 || !integer(raw.maxMutationsPerTarget) || raw.maxMutationsPerTarget < 1 || raw.maxMutationsPerTarget > 16 || rawOperations.length > raw.maxMutationsPerTarget) return null;
  const measurement = readExactDataRecord(raw.measurement, ['scope', 'metrics', 'maxSamples']);
  const rawMetrics = readDenseDataArray(measurement?.metrics, 7);
  if (!measurement || (measurement.scope !== 'document' && measurement.scope !== 'active-layer') || !rawMetrics || rawMetrics.length === 0 || !integer(measurement.maxSamples) || measurement.maxSamples < 1 || measurement.maxSamples > 1000) return null;

  const seenOps = new Set<string>(); const operations: Array<{ operation: Operation; parameterBounds: ParameterBound[] }> = [];
  for (const item of rawOperations) {
    const operation = readExactDataRecord(item, ['operation', 'parameterBounds']);
    const rawBounds = readDenseDataArray(operation?.parameterBounds, 2);
    if (!operation || !OPS.includes(operation.operation as Operation) || seenOps.has(operation.operation as string) || !rawBounds || rawBounds.length !== expectedParameterKeys(operation.operation as Operation).length) return null;
    const name = operation.operation as Operation; const seenParameters = new Set<string>(); const bounds: ParameterBound[] = [];
    for (const candidate of rawBounds) {
      const bound = readExactDataRecord(candidate, ['key', 'min', 'max', 'unit']);
      if (!bound || typeof bound.key !== 'string' || !safe(bound.min) || !safe(bound.max) || bound.min > bound.max || (bound.unit !== 'basis-points' && bound.unit !== 'boolean' && bound.unit !== 'index')) return null;
      const parsed: ParameterBound = { key: bound.key, min: bound.min, max: bound.max, unit: bound.unit };
      if (seenParameters.has(parsed.key) || !isExpectedParameter(name, parsed)) return null;
      seenParameters.add(parsed.key); appendDenseData(bounds, parsed);
    }
    if (!expectedParameterKeys(name).every(key => seenParameters.has(key))) return null;
    seenOps.add(name); appendDenseData(operations, { operation: name, parameterBounds: bounds });
  }
  const metrics: Metric[] = []; const seenMeasurement = new Set<string>();
  for (const candidate of rawMetrics) {
    if (!METRICS.includes(candidate as Metric) || seenMeasurement.has(candidate as string)) return null;
    seenMeasurement.add(candidate as string); appendDenseData(metrics, candidate as Metric);
  }
  const operationNames = operations.map(item => item.operation); const postconditions: Array<{ metric: Metric; comparator: 'gte' | 'lte' | 'eq'; value: number; tolerance: number }> = []; const seenPostconditions = new Set<string>();
  for (const candidate of rawPostconditions) {
    const item = readExactDataRecord(candidate, ['metric', 'comparator', 'value', 'tolerance']);
    if (!item || !METRICS.includes(item.metric as Metric) || seenPostconditions.has(item.metric as string) || (item.comparator !== 'gte' && item.comparator !== 'lte' && item.comparator !== 'eq') || !safe(item.value) || !safe(item.tolerance) || item.tolerance < 0 || (!seenMeasurement.has(item.metric as string) && !isDirectOperationMetric(item.metric as Metric, operationNames))) return null;
    seenPostconditions.add(item.metric as string); appendDenseData(postconditions, { metric: item.metric as Metric, comparator: item.comparator, value: item.value, tolerance: item.tolerance });
  }
  return freezeDto({ version: ADAPTIVE_GOAL_ENVELOPE_V1, profileId: 'project-l', goalDigest: raw.goalDigest, operations, requiredPostconditions: postconditions, measurement: { scope: measurement.scope, metrics, maxSamples: measurement.maxSamples }, maxTargets: raw.maxTargets, maxMutationsPerTarget: raw.maxMutationsPerTarget });
}

export async function fingerprintAdaptiveGoalEnvelopeV1(value: unknown): Promise<string> {
  const parsed = parseAdaptiveGoalEnvelopeV1(value);
  if (!parsed) throw new TypeError('Invalid adaptive goal envelope.');
  const bytes = new TextEncoder().encode(JSON.stringify(['gimpshop/adaptive-goal-envelope/v1', parsed]));
  const output = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(output), byte => byte.toString(16).padStart(2, '0')).join('');
}
