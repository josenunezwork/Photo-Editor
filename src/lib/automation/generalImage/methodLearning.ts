import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { GENERAL_IMAGE_METHOD_LIMITS, type GeneralImageMethodVersion, type GeneralImageSelectedMethodLearning } from './methodTypes';

export const GENERAL_IMAGE_METHOD_LEARNING_LIMITS = /*#__PURE__*/ Object.freeze({ observations: 4, summary: 400 });
export interface GeneralImageMethodLearningConditions {
  readonly artifactKind: 'python' | 'composition' | 'image-service';
  readonly referenceCount: number;
  readonly targetMode: 'whole-image' | 'region' | 'task-allowed-area';
  readonly protectedArea: boolean;
}
export interface GeneralImageMethodLearningProjection {
  readonly methodId: string;
  readonly contentDigest: string;
  readonly outcome: 'tested-here' | 'failed-here' | 'unreviewed';
  readonly reason: 'accepted' | 'hard-check-failed' | 'critic-rejected' | 'critic-uncertain' | 'execution-failed' | 'unreviewed';
  readonly conditions: GeneralImageMethodLearningConditions;
  readonly reviewBasis: 'routine' | 'expert' | 'human' | 'none';
}
/** Advisory local history cannot issue qualification or supply tested/reused proof. */
export interface GeneralImageMethodLearningObservation extends GeneralImageMethodLearningProjection {
  readonly summary: string | null;
}
export type GeneralImageMethodLearningBinding = Pick<GeneralImageMethodVersion, 'methodId' | 'contentDigest'>;

function parseEntry(value: unknown, local: boolean): GeneralImageMethodLearningObservation | null {
  const v = readExactDataRecord(value, { required: ['methodId', 'contentDigest', 'outcome', 'reason', 'conditions', 'reviewBasis', ...(local ? ['summary'] : [])] });
  if (!v || typeof v.methodId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(v.methodId)
    || typeof v.contentDigest !== 'string' || !/^[a-f0-9]{64}$/.test(v.contentDigest)
    || !['tested-here', 'failed-here', 'unreviewed'].includes(v.outcome as string)
    || !['accepted', 'hard-check-failed', 'critic-rejected', 'critic-uncertain', 'execution-failed', 'unreviewed'].includes(v.reason as string)
    || !['routine', 'expert', 'human', 'none'].includes(v.reviewBasis as string)) return null;
  // A visual verdict and a settled trial are separate facts; advisory history cannot invent either.
  if (v.outcome === 'tested-here' && v.reason !== 'accepted'
    || v.outcome === 'unreviewed' && v.reason !== 'unreviewed' && v.reason !== 'critic-uncertain'
    || v.outcome === 'failed-here' && (v.reason === 'unreviewed' || v.reason === 'critic-uncertain')) return null;
  const c = readExactDataRecord(v.conditions, { required: ['artifactKind', 'referenceCount', 'targetMode', 'protectedArea'] });
  if (!c || !['python', 'composition', 'image-service'].includes(c.artifactKind as string)
    || typeof c.referenceCount !== 'number' || !Number.isSafeInteger(c.referenceCount) || c.referenceCount < 0 || c.referenceCount > GENERAL_IMAGE_METHOD_LIMITS.referenceSlots
    || !['whole-image', 'region', 'task-allowed-area'].includes(c.targetMode as string) || typeof c.protectedArea !== 'boolean') return null;
  if (local && !(v.summary === null || typeof v.summary === 'string' && v.summary.length <= GENERAL_IMAGE_METHOD_LEARNING_LIMITS.summary)) return null;
  return Object.freeze({ methodId: v.methodId, contentDigest: v.contentDigest,
    outcome: v.outcome as GeneralImageMethodLearningObservation['outcome'], reason: v.reason as GeneralImageMethodLearningObservation['reason'],
    reviewBasis: v.reviewBasis as GeneralImageMethodLearningObservation['reviewBasis'],
    conditions: Object.freeze({ artifactKind: c.artifactKind as GeneralImageMethodLearningConditions['artifactKind'], referenceCount: c.referenceCount,
      targetMode: c.targetMode as GeneralImageMethodLearningConditions['targetMode'], protectedArea: c.protectedArea }), summary: local ? v.summary as string | null : null });
}

export function parseGeneralImageMethodLearningObservations(value: unknown, binding: GeneralImageMethodLearningBinding): readonly GeneralImageMethodLearningObservation[] | null {
  const values = readDenseDataArray(value, GENERAL_IMAGE_METHOD_LEARNING_LIMITS.observations);
  if (!values) return null;
  const parsed = values.map(item => parseEntry(item, true));
  if (parsed.some(item => !item || item.methodId !== binding.methodId || item.contentDigest !== binding.contentDigest)) return null;
  return Object.freeze(parsed as GeneralImageMethodLearningObservation[]);
}

export function retainGeneralImageMethodLearningObservation(existing: unknown, observation: unknown, binding: GeneralImageMethodLearningBinding): readonly GeneralImageMethodLearningObservation[] | null {
  const previous = parseGeneralImageMethodLearningObservations(existing, binding);
  const next = parseGeneralImageMethodLearningObservations([observation], binding);
  return previous && next ? Object.freeze([...previous, ...next].slice(-GENERAL_IMAGE_METHOD_LEARNING_LIMITS.observations)) : null;
}

export function parseGeneralImageMethodLearningProjection(value: unknown, selected: readonly GeneralImageMethodLearningBinding[]): readonly GeneralImageMethodLearningProjection[] | null {
  const values = readDenseDataArray(value, GENERAL_IMAGE_METHOD_LIMITS.catalogMethods * GENERAL_IMAGE_METHOD_LEARNING_LIMITS.observations);
  if (!values) return null;
  const counts = new Map<string, number>();
  const result: GeneralImageMethodLearningProjection[] = [];
  for (const raw of values) {
    const entry = parseEntry(raw, false);
    if (!entry || !selected.some(method => method.methodId === entry.methodId && method.contentDigest === entry.contentDigest)) return null;
    const key = `${entry.methodId}:${entry.contentDigest}`;
    const count = (counts.get(key) ?? 0) + 1;
    if (count > GENERAL_IMAGE_METHOD_LEARNING_LIMITS.observations) return null;
    counts.set(key, count);
    result.push(Object.freeze({ methodId: entry.methodId, contentDigest: entry.contentDigest, outcome: entry.outcome,
      reason: entry.reason, conditions: entry.conditions, reviewBasis: entry.reviewBasis }));
  }
  return Object.freeze(result);
}

/** Projection is an allowlist; local free text and proof material never enter this field. */
export function projectGeneralImageMethodLearning(selected: readonly GeneralImageSelectedMethodLearning[]): readonly GeneralImageMethodLearningProjection[] {
  const projected: GeneralImageMethodLearningProjection[] = [];
  for (const context of selected) {
    const observations = parseGeneralImageMethodLearningObservations(context.observations, context);
    if (!observations) continue;
    for (const entry of observations) projected.push(Object.freeze({ methodId: entry.methodId, contentDigest: entry.contentDigest,
      outcome: entry.outcome, reason: entry.reason, conditions: entry.conditions, reviewBasis: entry.reviewBasis }));
  }
  return parseGeneralImageMethodLearningProjection(projected, selected) ?? Object.freeze([]);
}
